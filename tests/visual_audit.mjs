import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import zlib from 'node:zlib';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';
import { detectMediaBinaries } from '../sidecars/anchor_wheel/backend/video_service.mjs';

const AUDIT_CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function makeAuditZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const item of entries) {
    const nameBuf = Buffer.from(item.name, 'utf8');
    const rawBuf = Buffer.isBuffer(item.data) ? item.data : Buffer.from(String(item.data || ''), 'utf8');
    const compBuf = rawBuf.length ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = rawBuf.length ? 8 : 0;
    let crc = 0xffffffff;
    for (let i = 0; i < rawBuf.length; i++) crc = AUDIT_CRC_TABLE[(crc ^ rawBuf[i]) & 0xff] ^ (crc >>> 8);
    crc = (crc ^ 0xffffffff) >>> 0;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lh, nameBuf, compBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);
    offset += lh.length + nameBuf.length + compBuf.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function findBrowserExe() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error('No headless Chromium browser (Chrome/Edge) found');
}

async function waitForPortFile(userDataDir, timeoutMs = 8000) {
  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(portFile)) {
      const lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
      const port = Number(lines[0]);
      if (Number.isInteger(port) && port > 0) return port;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Timed out waiting for headless browser DevToolsActivePort');
}

class AuditCdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 1;
    this.pending = new Map();
    this.errors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails;
        this.errors.push(d?.exception?.description || d?.text || 'Uncaught exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.errors.push(msg.params.args?.map((a) => a.value || a.description).join(' ') || 'console.error');
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalAsync(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    return res?.result?.value;
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width <= 480,
    });
    await new Promise((r) => setTimeout(r, 180));
  }

  async screenshot(outPath) {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(outPath, Buffer.from(res.data, 'base64'));
  }
}

async function runAudit() {
  const outDir = process.argv[2] || path.join(os.tmpdir(), 'aw-audit-shots');
  fs.mkdirSync(outDir, { recursive: true });

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-vis-'));
  const wsDir = path.join(tmpDirOr(tmpRoot), 'ws');
  const brainDir = path.join(tmpRoot, 'brain');
  const convBrain = path.join(brainDir, 'conv-demo-01');
  const dataDir = path.join(tmpRoot, 'data');
  const profileDir = path.join(tmpRoot, 'chrome-profile');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(convBrain, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });

  // Create realistic test workspace & artifacts
  const pyFile = path.join(wsDir, 'render_pipeline.py');
  fs.writeFileSync(
    pyFile,
    'import math\n\ndef render_frame(idx: int, fps: int = 60):\n    t = idx / fps\n    return math.sin(t * 2.0)\n',
    'utf8'
  );
  const archMd = path.join(wsDir, 'architecture_notes.md');
  fs.writeFileSync(archMd, '# 渲染管线架构说明\n\n详见核心模块 `render_pipeline.py`。\n', 'utf8');
  const notesMd = path.join(wsDir, 'audio_sync.md');
  fs.writeFileSync(notesMd, '# 声画同步规则\n\n对齐节拍头与嘴型偏移校验。\n', 'utf8');
  const gbkFile = path.join(wsDir, 'legacy_log_gbk.txt');
  fs.writeFileSync(
    gbkFile,
    Buffer.concat([
      Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4, 0xb1, 0xa8, 0xb8, 0xe6]), // 中文测试报告
      Buffer.from(': ', 'ascii'),
      Buffer.from([0xd5, 0xfd, 0xb3, 0xa3, 0xbd, 0xe2, 0xc2, 0xeb, 0xce, 0xde, 0xc2, 0xd2, 0xc2, 0xeb]), // 正常解码无乱码
      Buffer.from('\nLine 2: ASCII fallback check.\n', 'ascii'),
    ])
  );
  const svgFile = path.join(wsDir, 'preview_card.svg');
  fs.writeFileSync(
    svgFile,
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160"><rect width="320" height="160" rx="16" fill="#182032"/><circle cx="160" cy="80" r="44" fill="#669df6" fill-opacity="0.3" stroke="#669df6" stroke-width="3"/></svg>',
    'utf8'
  );
  const extraPngs = [1, 2, 3, 4, 5].map((n) => {
    const p = path.join(wsDir, `frame_0${n}.svg`);
    fs.writeFileSync(p, `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#234"/></svg>`, 'utf8');
    return p;
  });

  // Rich Office fixtures (DOCX, XLSX, PPTX) for visual audit
  const sampleDocx = path.join(wsDir, '调查问卷与阶段报告样本.docx');
  fs.writeFileSync(
    sampleDocx,
    makeAuditZip([
      {
        name: 'docProps/core.xml',
        data: `<cp:coreProperties xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>短视频用户碎片化观看行为调查报告</dc:title><dc:creator>研究小组</dc:creator></cp:coreProperties>`,
      },
      {
        name: 'word/styles.xml',
        data: `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/></w:rPr></w:style></w:styles>`,
      },
      {
        name: 'word/numbering.xml',
        data: `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="%1、"/></w:lvl></w:abstractNum><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`,
      },
      {
        name: 'word/footnotes.xml',
        data: `<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1"><w:p><w:r><w:t>有效问卷回收率 92.4%，覆盖 18-29 岁青年群体。</w:t></w:r></w:p></w:footnote></w:footnotes>`,
      },
      {
        name: 'word/document.xml',
        data: `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/><w:jc w:val="center"/></w:pPr><w:r><w:t>短视频用户碎片化观看行为调查报告</w:t></w:r></w:p>
          <w:p><w:pPr><w:ind w:firstLineChars="200"/></w:pPr><w:r><w:rPr><w:color w:val="000000"/></w:rPr><w:t>本报告聚焦青年群体在日常通勤与睡前场景中的碎片化观看习惯，重点分析倍速播放、跳转进度条与完播率变化。</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>一、核心样本分布</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>高频场景：</w:t></w:r><w:r><w:t>通勤途中与睡前 30 分钟占比合计达到 68.5%。</w:t></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:rPr><w:b/><w:color w:val="C00000"/></w:rPr><w:t>关键发现：</w:t></w:r><w:r><w:t>超过六成受访者在观看 3 分钟以上内容时会开启 1.5x 倍速。</w:t></w:r></w:p>
          <w:tbl>
            <w:tblGrid><w:gridCol w:w="2600"/><w:gridCol w:w="2200"/><w:gridCol w:w="2200"/></w:tblGrid>
            <w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:shd w:fill="E8EEF5"/></w:tcPr><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>维度</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:shd w:fill="E8EEF5"/></w:tcPr><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>B站样本</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:shd w:fill="E8EEF5"/></w:tcPr><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>抖音样本</w:t></w:r></w:p></w:tc></w:tr>
            <w:tr><w:tc><w:p><w:r><w:t>日均观看时长</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>74 分钟</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>89 分钟</w:t></w:r></w:p></w:tc></w:tr>
            <w:tr><w:tc><w:p><w:r><w:t>常用倍速比例</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>64.2%</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>41.8%</w:t></w:r></w:p></w:tc></w:tr>
          </w:tbl>
          <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>二、后续跟进建议</w:t></w:r></w:p>
          <w:p><w:r><w:t>建议结合深度访谈对「信息过载疲劳」现象作进一步质性补充。</w:t></w:r></w:p>
        </w:body></w:document>`,
      },
    ])
  );

  const sampleXlsx = path.join(wsDir, '阅读书单汇总.xlsx');
  fs.writeFileSync(
    sampleXlsx,
    makeAuditZip([
      {
        name: 'xl/workbook.xml',
        data: `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="传播学书单" sheetId="1" r:id="rId1"/><sheet name="方法论参考" sheetId="2" r:id="rId2"/></sheets></workbook>`,
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`,
      },
      {
        name: 'xl/sharedStrings.xml',
        data: `<sst><si><t>书名</t></si><si><t>作者</t></si><si><t>推荐年级</t></si><si><t>理解媒介</t></si><si><t>麦克卢汉</t></si><si><t>大二</t></si><si><t>传播学教程</t></si><si><t>郭庆光</t></si><si><t>大一</t></si></sst>`,
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="s"><v>5</v></c></row><row r="3"><c r="A3" t="s"><v>6</v></c><c r="B3" t="s"><v>7</v></c><c r="C3" t="s"><v>8</v></c></row></sheetData></worksheet>`,
      },
      {
        name: 'xl/worksheets/sheet2.xml',
        data: `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>研究方法书目</t></is></c></row></sheetData></worksheet>`,
      },
    ])
  );

  const samplePptx = path.join(wsDir, '课堂汇报演示.pptx');
  fs.writeFileSync(
    samplePptx,
    makeAuditZip([
      {
        name: 'ppt/presentation.xml',
        data: `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldSz cx="12192000" cy="6858000"/><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>`,
      },
      {
        name: 'ppt/_rels/presentation.xml.rels',
        data: `<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>`,
      },
      {
        name: 'ppt/theme/theme1.xml',
        data: `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Studio"><a:dk1><a:srgbClr val="111827"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="0D9488"/></a:accent2><a:accent3><a:srgbClr val="F59E0B"/></a:accent3></a:clrScheme></a:themeElements></a:theme>`,
      },
      {
        name: 'ppt/charts/chart1.xml',
        data: `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>各端样本完播率对比 (%)</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:barDir val="col"/><c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>1.0x 原速</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>通勤场景</c:v></c:pt><c:pt idx="1"><c:v>午休场景</c:v></c:pt><c:pt idx="2"><c:v>睡前场景</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>48</c:v></c:pt><c:pt idx="1"><c:v>63</c:v></c:pt><c:pt idx="2"><c:v>81</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser><c:ser><c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>1.5x 倍速</c:v></c:pt></c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>通勤场景</c:v></c:pt><c:pt idx="1"><c:v>午休场景</c:v></c:pt><c:pt idx="2"><c:v>睡前场景</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>76</c:v></c:pt><c:pt idx="1"><c:v>79</c:v></c:pt><c:pt idx="2"><c:v>72</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`,
      },
      {
        name: 'ppt/slides/_rels/slide1.xml.rels',
        data: `<Relationships><Relationship Id="rNote1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/><Relationship Id="rChart1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>`,
      },
      {
        name: 'ppt/slides/slide1.xml',
        data: `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld>
          <p:bg><p:bgPr><a:solidFill><a:srgbClr val="F8FAFC"/></a:solidFill></p:bgPr></p:bg>
          <p:spTree>
            <p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="220000" cy="6858000"/></a:xfrm><a:prstGeom prst="rect"/><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></p:spPr></p:sp>
            <p:sp><p:spPr><a:xfrm><a:off x="720000" y="480000"/><a:ext cx="10600000" cy="860000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="2800" b="1"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:rPr><a:t>新媒体调查方法 · 阶段汇报</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:spPr><a:xfrm><a:off x="720000" y="1280000"/><a:ext cx="9200000" cy="520000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="1400"><a:solidFill><a:srgbClr val="475569"/></a:solidFill></a:rPr><a:t>短视频平台青年用户碎片化观看机制与倍速行为研究</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:spPr><a:xfrm><a:off x="720000" y="2100000"/><a:ext cx="4300000" cy="1850000"/></a:xfrm><a:prstGeom prst="roundRect"/><a:solidFill><a:srgbClr val="EFF6FF"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="BFDBFE"/></a:solidFill></a:ln></p:spPr><p:txBody><a:bodyPr lIns="180000" tIns="140000"/><a:p><a:r><a:rPr sz="1500" b="1"><a:solidFill><a:srgbClr val="1D4ED8"/></a:solidFill></a:rPr><a:t>样本回收 92.4%</a:t></a:r></a:p><a:p><a:r><a:rPr sz="1200"><a:solidFill><a:srgbClr val="334155"/></a:solidFill></a:rPr><a:t>有效样本 N = 648，覆盖双城高校在读群体</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:spPr><a:xfrm><a:off x="720000" y="4250000"/><a:ext cx="4300000" cy="1850000"/></a:xfrm><a:prstGeom prst="roundRect"/><a:solidFill><a:srgbClr val="F0FDFA"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="99F6E4"/></a:solidFill></a:ln></p:spPr><p:txBody><a:bodyPr lIns="180000" tIns="140000"/><a:p><a:r><a:rPr sz="1500" b="1"><a:solidFill><a:srgbClr val="0F766E"/></a:solidFill></a:rPr><a:t>倍速常态化 64.2%</a:t></a:r></a:p><a:p><a:r><a:rPr sz="1200"><a:solidFill><a:srgbClr val="334155"/></a:solidFill></a:rPr><a:t>3 分钟以上中长内容普遍启用 1.5x 观看</a:t></a:r></a:p></p:txBody></p:sp>
            <p:graphicFrame><p:xfrm><a:off x="5450000" y="2100000"/><a:ext cx="6050000" cy="4000000"/></p:xfrm><a:graphic><a:graphicData><c:chart r:id="rChart1"/></a:graphicData></a:graphic></p:graphicFrame>
          </p:spTree></p:cSld></p:sld>`,
      },
      {
        name: 'ppt/slides/slide2.xml',
        data: `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld>
          <p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:bgPr></p:bg>
          <p:spTree>
            <p:sp><p:spPr><a:xfrm><a:off x="720000" y="520000"/><a:ext cx="10600000" cy="800000"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="2400" b="1"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:rPr><a:t>研究推进链路</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:spPr><a:xfrm><a:off x="720000" y="2300000"/><a:ext cx="3100000" cy="1400000"/></a:xfrm><a:prstGeom prst="chevron"/><a:solidFill><a:srgbClr val="1E40AF"/></a:solidFill></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1500" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>1. 问卷预调研</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:spPr><a:xfrm><a:off x="4300000" y="2300000"/><a:ext cx="3100000" cy="1400000"/></a:xfrm><a:prstGeom prst="chevron"/><a:solidFill><a:srgbClr val="2563EB"/></a:solidFill></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1500" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>2. 分层抽样回收</a:t></a:r></a:p></p:txBody></p:sp>
            <p:sp><p:spPr><a:xfrm><a:off x="7880000" y="2300000"/><a:ext cx="3100000" cy="1400000"/></a:xfrm><a:prstGeom prst="chevron"/><a:solidFill><a:srgbClr val="0D9488"/></a:solidFill></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1500" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>3. 深度访谈交叉</a:t></a:r></a:p></p:txBody></p:sp>
          </p:spTree></p:cSld></p:sld>`,
      },
      {
        name: 'ppt/notesSlides/notesSlide1.xml',
        data: `<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>开场 30 秒：简要介绍选题来源与样本覆盖范围。</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`,
      },
    ])
  );

  // Interactive 3D Octahedron + Jupyter Notebook fixtures for v0.9.0 visual audit
  const sampleObj = path.join(wsDir, '几何白模样本.obj');
  fs.writeFileSync(
    sampleObj,
    [
      'v 0 1.25 0',
      'v 1 0 0',
      'v 0 0 1',
      'v -1 0 0',
      'v 0 0 -1',
      'v 0 -1.25 0',
      'f 1 3 2',
      'f 1 2 5',
      'f 1 5 4',
      'f 1 4 3',
      'f 6 2 3',
      'f 6 5 2',
      'f 6 4 5',
      'f 6 3 4',
    ].join('\n'),
    'utf8'
  );

  const sampleIpynb = path.join(wsDir, '数据回归分析.ipynb');
  fs.writeFileSync(
    sampleIpynb,
    JSON.stringify({
      metadata: { kernelspec: { display_name: 'Python 3.12' } },
      cells: [
        { cell_type: 'markdown', source: ['# 碎片化观看时长回归模型\n', '检验日均短视频打开频次与注意力的相关性。'] },
        {
          cell_type: 'code',
          execution_count: 4,
          source: ['import numpy as np\n', 'r2, p_val = 0.684, 0.0003\n', 'print(f"R² = {r2:.3f}, p = {p_val}")'],
          outputs: [{ output_type: 'stream', name: 'stdout', text: ['R² = 0.684, p = 0.0003\n'] }],
        },
      ],
    }),
    'utf8'
  );

  // Real .wav & .mov & portrait .mp4 clips for Media Studio visual audit (generated via local ffmpeg when present)
  let sampleMov = null;
  let samplePortraitMp4 = null;
  let sampleWav = null;
  const mediaBins = detectMediaBinaries();
  if (mediaBins.ffmpegBin) {
    sampleWav = path.join(wsDir, '对话配音采样.wav');
    // Organic stereo voice-like waveform: dynamic modulated phrasing + 0.75s breath pause + stereo crescendo + peak
    execFileSync(
      mediaBins.ffmpegBin,
      [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', "aevalsrc='0.78*sin(2*PI*330*t)*(0.5+0.5*sin(2*PI*3.1*t))*exp(-0.22*t)|0.52*sin(2*PI*495*t)*(0.5+0.5*cos(2*PI*2.4*t))*exp(-0.18*t)':s=48000:d=2.2",
        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=0.78',
        '-f', 'lavfi', '-i', "aevalsrc='0.96*sin(2*PI*260*t)*(0.55+0.45*sin(2*PI*4.5*t))|0.82*sin(2*PI*390*t)*(0.5+0.5*sin(2*PI*3.2*t))':s=48000:d=2.4",
        '-f', 'lavfi', '-i', "aevalsrc='0.44*sin(2*PI*440*t)*exp(-1.4*t)|0.64*sin(2*PI*554*t)*exp(-1.2*t)':s=48000:d=1.2",
        '-filter_complex', '[0:a][1:a][2:a][3:a]concat=n=4:v=0:a=1[out]',
        '-map', '[out]', '-c:a', 'pcm_s16le',
        sampleWav,
      ],
      { stdio: 'ignore', windowsHide: true, timeout: 15000 }
    );

    sampleMov = path.join(wsDir, '分镜预览样片_prores.mov');
    execFileSync(
      mediaBins.ffmpegBin,
      [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=3.2',
        '-i', sampleWav,
        '-shortest',
        '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le',
        '-c:a', 'pcm_s16le',
        sampleMov,
      ],
      { stdio: 'ignore', windowsHide: true, timeout: 20000 }
    );

    samplePortraitMp4 = path.join(wsDir, '竖屏镜头样片_1080x1920.mp4');
    execFileSync(
      mediaBins.ffmpegBin,
      [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'testsrc2=size=1080x1920:rate=30:duration=2.6',
        '-i', sampleWav,
        '-shortest',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-c:a', 'aac', '-b:a', '96k',
        samplePortraitMp4,
      ],
      { stdio: 'ignore', windowsHide: true, timeout: 25000 }
    );
  }

  const grandparentMd = path.join(convBrain, '00_总纲入口.md');
  const summaryMd = path.join(convBrain, 'V2_验收汇总报告.md');
  fs.writeFileSync(
    grandparentMd,
    `# 项目总纲\n\n- [V2 验收汇总报告](${summaryMd})\n- [architecture_notes.md](${archMd})\n`,
    'utf8'
  );
  fs.writeFileSync(
    summaryMd,
    [
      '# V2 音画同步交付验收总览',
      '',
      '本报告汇总了本次重构涉及的全部核心脚本、架构文档与分镜图：',
      '',
      '| 模块 | 关联文件 | 说明 |',
      '| :--- | :--- | :--- |',
      `| 核心管线 | [render_pipeline.py](${pyFile}) | 主帧率计算与曲线采样 |`,
      `| 架构设计 | [architecture_notes.md](${archMd}) | 模块职责拆分 |`,
      `| 声画规范 | [audio_sync.md](${notesMd}) | 节拍对齐检查 |`,
      `| 历史日志 | [legacy_log_gbk.txt](${gbkFile}) | GBK 编码日志样本 |`,
      ...(sampleWav ? [`| 配音采样 | [对话配音采样.wav](${sampleWav}) | 声学波形台与悬停微波形 |`] : []),
      ...(sampleMov ? [`| 分镜样片 | [分镜预览样片_prores.mov](${sampleMov}) | ProRes Alpha 监看样片 |`] : []),
      `| 预览图0 | [preview_card.svg](${svgFile}) | 矢量预览样本 |`,
      ...extraPngs.map((ep, i) => `| 分镜${i + 1} | [frame_0${i + 1}.svg](${ep}) | 序列帧 ${i + 1} |`),
      `| 已删除项 | [ghost_missing.md](${path.join(wsDir, 'ghost_missing.md')}) | 测试失效链接标红 |`,
      '',
      '```python',
      'print("AnchorWheel optical code block")',
      '```',
    ].join('\n'),
    'utf8'
  );

  // Build fixture SQLite DB for Global File Finder visual audit
  const auditDbPath = path.join(tmpRoot, 'audit_conversation_summaries.db');
  const auditDb = new DatabaseSync(auditDbPath);
  auditDb.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT,
      preview TEXT,
      step_count INTEGER,
      last_modified_time TEXT,
      workspace_uris TEXT
    );
    CREATE TABLE conversations_fts (
      conversation_id TEXT,
      chunk_index INTEGER,
      last_modified_time INTEGER,
      last_step_created_at INTEGER,
      title TEXT,
      workspace TEXT,
      project TEXT,
      user_body TEXT,
      agent_body TEXT
    );
  `);
  const wsUriArr = JSON.stringify([pathToFileURL(wsDir).href]);
  const insS = auditDb.prepare(
    'INSERT INTO conversation_summaries (conversation_id, title, preview, step_count, last_modified_time, workspace_uris) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insS.run(
    'aaaa1111-2222-3333-4444-555566667777',
    '三期视频批注与无遮挡预览验收',
    [samplePortraitMp4, sampleMov, sampleWav].filter(Boolean).join(' '),
    18,
    new Date(Date.now() - 18 * 60 * 1000).toISOString(),
    wsUriArr
  );
  insS.run(
    'bbbb1111-2222-3333-4444-555566667777',
    '课堂汇报演示与三维白模检查',
    `${samplePptx} ${sampleObj} ${svgFile}`,
    11,
    new Date(Date.now() - 5 * 3600 * 1000).toISOString(),
    wsUriArr
  );
  insS.run(
    'cccc1111-2222-3333-4444-555566667777',
    '渲染脚本与历史编码修复',
    `${pyFile} ${archMd} ${gbkFile}`,
    9,
    new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(),
    wsUriArr
  );
  auditDb.close();

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    port: 0,
    dataDir,
    workspaceRoots: [wsDir],
    brainDir,
    fileSearchOptions: { dbPath: auditDbPath, brainDir },
  });

  let browserProc = null;
  let ws = null;

  try {
    const exe = findBrowserExe();
    browserProc = spawn(
      exe,
      [
        '--headless=new',
        '--disable-gpu',
        '--disable-extensions',
        '--disable-component-extensions-with-background-pages',
        '--disable-sync',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-default-apps',
        `--explicitly-allowed-ports=${inst.port}`,
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true }
    );

    const cdpPort = await waitForPortFile(profileDir);
    const pages = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const page = pages.find((p) => p.type === 'page') || pages[0];
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    const cdp = new AuditCdp(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    const baseUrl = `http://127.0.0.1:${inst.port}/`;
    await cdp.setViewport(1440, 940);
    await cdp.send('Page.navigate', { url: baseUrl });
    await new Promise((r) => setTimeout(r, 700));

    // 1. 1440px Dark Obsidian Home Desk + verify [hidden] subbar pills & encoding banner are truly hidden (0px height!)
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
    await new Promise((r) => setTimeout(r, 150));
    const hiddenCheckHome = await cdp.evalAsync(`(() => {
      const ids = ['aw-encoding-banner', 'aw-btn-tree', 'aw-btn-pin-anchor', 'aw-btn-links', 'aw-btn-reveal', 'aw-btn-encoding'];
      return ids.filter((id) => {
        const el = document.getElementById(id);
        return el && el.getBoundingClientRect().height > 0;
      });
    })()`);
    await cdp.screenshot(path.join(outDir, '01_1440_obsidian_home.png'));

    // Navigate grandparent -> summary so ancestor trunk has grandparent + parent!
    await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(grandparentMd)})`);
    await new Promise((r) => setTimeout(r, 250));
    await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(summaryMd)})`);
    await new Promise((r) => setTimeout(r, 350));

    // 2. 1440px Obsidian Bilateral Wheel (holdMode = true, zero bottom buttons, hover image arc + open rail)
    await cdp.evalAsync(`(() => {
      window.__awWorkbench.openBilateralWheel(560, 420, { holdMode: true, persistOnScroll: false });
    })()`);
    await new Promise((r) => setTimeout(r, 180));
    await cdp.evalAsync(`(() => {
      const arcs = document.querySelectorAll('.aw-bi-cat-arc:not([data-empty="1"])');
      arcs[0]?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    })()`);
    await new Promise((r) => setTimeout(r, 180));
    await cdp.evalAsync(`(() => {
      const more = document.querySelector('.aw-bi-more-pill');
      more?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    })()`);
    await new Promise((r) => setTimeout(r, 200));
    await cdp.evalAsync(`(() => {
      const firstSub = document.querySelector('.aw-bi-rail-item');
      firstSub?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    })()`);
    await new Promise((r) => setTimeout(r, 420));
    await cdp.screenshot(path.join(outDir, '02_1440_obsidian_bilateral.png'));

    // 3. 1440px Warm AE Tree (Tab persistent) + 0.25s hover preview
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'warm')`);
    await cdp.evalAsync(`window.__awWorkbench.openAeTree({ fromTabMode: true })`);
    await new Promise((r) => setTimeout(r, 250));
    await cdp.evalAsync(`(() => {
      const firstChild = document.querySelector('.aw-tree-row[data-current="1"] .aw-tree-child');
      firstChild?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    })()`);
    await new Promise((r) => setTimeout(r, 420));
    await cdp.screenshot(path.join(outDir, '03_1440_warm_aetree_preview.png'));

    // 4. 1440px Obsidian Settings & Reactive Interactive Guide Modal (strict single-active tri-state)
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
    await cdp.evalAsync(`window.__awWorkbench.openSettingsModal('modes')`);
    await new Promise((r) => setTimeout(r, 320));
    await cdp.screenshot(path.join(outDir, '04_1440_obsidian_settings_modes.png'));

    // 4b. Verify reactive click-switch to ae_tree + right parentDirection mirror in live preview!
    await cdp.evalAsync(`(() => {
      const p = document.getElementById('aw-sm-pdir');
      if (p) { p.value = 'right'; p.dispatchEvent(new Event('change', { bubbles: true })); }
      document.querySelector('[data-aw-guide-card="ae_tree"]')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 320));
    await cdp.screenshot(path.join(outDir, '04b_1440_obsidian_settings_reactive.png'));

    // 4c. 1440px Obsidian Categories Tab with 7 custom categories + '其他' (8 total sectors, zero overlap!)
    await cdp.evalAsync(`(() => {
      document.querySelector('[data-aw-sm-tab="categories"]')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 120));
    await cdp.evalAsync(`(() => {
      const add = document.getElementById('aw-sm-add-rule');
      if (add) { add.click(); add.click(); add.click(); add.click(); }
      const body = document.querySelector('.aw-settings-body');
      if (body) body.scrollTop = 0;
    })()`);
    await new Promise((r) => setTimeout(r, 260));
    await cdp.screenshot(path.join(outDir, '04c_1440_obsidian_settings_7cats.png'));

    // 4d. 1440px Obsidian Settings Storage / Update & Compat Diagnostics (scroll down to reveal full compat + update card)
    await cdp.evalAsync(`(() => {
      document.querySelector('[data-aw-sm-tab="storage"]')?.click();
      setTimeout(() => {
        const box = document.getElementById('aw-sm-update-box');
        box?.scrollIntoView({ block: 'end' });
      }, 60);
    })()`);
    await new Promise((r) => setTimeout(r, 280));
    await cdp.screenshot(path.join(outDir, '08b_1440_obsidian_settings_compat.png'));

    // 4e. Close settings and inspect Backlinks / Outlinks Popover at 1440px
    await cdp.evalAsync(`(() => {
      document.getElementById('aw-sm-close')?.click();
      document.getElementById('aw-btn-links')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 220));
    await cdp.screenshot(path.join(outDir, '04d_1440_obsidian_links_popover.png'));

    // 5. 1100px Alabaster Light Theme AE Tree with stacked corner expanded
    await cdp.setViewport(1100, 860);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'alabaster')`);
    await cdp.evalAsync(`window.__awWorkbench.openAeTree({ fromTabMode: true })`);
    await new Promise((r) => setTimeout(r, 220));
    await cdp.evalAsync(`document.querySelector('.aw-tree-stack-corner')?.click()`);
    await new Promise((r) => setTimeout(r, 220));
    await cdp.screenshot(path.join(outDir, '05_1100_alabaster_aetree.png'));

    // 6. 390px Narrow side-pane Bilateral Wheel
    await cdp.setViewport(390, 844);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
    await cdp.evalAsync(`window.__awWorkbench.openBilateralWheel(195, 420, { holdMode: true })`);
    await new Promise((r) => setTimeout(r, 200));
    await cdp.evalAsync(`document.querySelectorAll('.aw-bi-cat-arc:not([data-empty="1"])')[0]?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))`);
    await new Promise((r) => setTimeout(r, 250));
    const overflowBilateral = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '06_390_obsidian_bilateral.png'));

    // 7. 390px Crystal Light AE Tree
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'crystal')`);
    await cdp.evalAsync(`window.__awWorkbench.openAeTree({ fromTabMode: true })`);
    await new Promise((r) => setTimeout(r, 250));
    const overflowTree = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '07_390_crystal_aetree.png'));

    // 8. 390px Alabaster Settings Modal (categories + storage compat)
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'alabaster')`);
    await cdp.evalAsync(`window.__awWorkbench.openSettingsModal('categories')`);
    await new Promise((r) => setTimeout(r, 250));
    const overflowSettings = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '08_390_alabaster_settings.png'));

    await cdp.evalAsync(`document.querySelector('[data-aw-sm-tab="storage"]')?.click()`);
    await new Promise((r) => setTimeout(r, 250));
    await cdp.evalAsync(`
      const body = document.querySelector('.aw-settings-body');
      if (body) body.scrollTop = body.scrollHeight;
    `);
    await new Promise((r) => setTimeout(r, 150));
    const overflowSettingsCompat = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '09_390_alabaster_settings_compat.png'));

    // 9. Mode 2 Directory View (1440px Obsidian with Bilateral Wheel + 390px Crystal)
    await cdp.evalAsync(`document.getElementById('aw-sm-close')?.click()`);
    await cdp.setViewport(1440, 900);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
    await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(wsDir)}, { inNewTab: true, isDirectory: true })`);
    await new Promise((r) => setTimeout(r, 280));
    await cdp.evalAsync(`window.__awWorkbench.openBilateralWheel(560, 420, { holdMode: true, persistOnScroll: false })`);
    await new Promise((r) => setTimeout(r, 180));
    await cdp.evalAsync(`document.querySelectorAll('.aw-bi-cat-arc:not([data-empty="1"])')[0]?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))`);
    await new Promise((r) => setTimeout(r, 220));
    await cdp.screenshot(path.join(outDir, '10_1440_obsidian_dir_wheel.png'));

    await cdp.setViewport(390, 844);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'crystal')`);
    await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(wsDir)}, { skipHistory: true, isDirectory: true })`);
    await new Promise((r) => setTimeout(r, 220));
    const overflowDirView = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '11_390_crystal_dir_view.png'));

    // 10. Rich Document Viewer Audit (DOCX Theme + Outline, DOCX Paper Mode, Narrow 390px DOCX, XLSX, PPTX)
    await cdp.setViewport(1440, 900);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
    await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(sampleDocx)}, { inNewTab: true })`);
    await new Promise((r) => setTimeout(r, 320));
    await cdp.evalAsync(`document.querySelector('[data-aw-doc-act="outline"]')?.click()`);
    await new Promise((r) => setTimeout(r, 140));
    await cdp.screenshot(path.join(outDir, '12_1440_obsidian_docx_outline.png'));

    await cdp.evalAsync(`document.querySelector('[data-aw-doc-act="paper"]')?.click()`);
    await new Promise((r) => setTimeout(r, 160));
    await cdp.screenshot(path.join(outDir, '13_1440_obsidian_docx_paper.png'));

    await cdp.setViewport(390, 844);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'crystal')`);
    await cdp.evalAsync(`document.querySelector('[data-aw-outline-close]')?.click(); document.querySelector('[data-aw-doc-act="paper"]')?.click();`);
    await new Promise((r) => setTimeout(r, 200));
    const overflowDocxNarrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '14_390_crystal_docx.png'));

    await cdp.setViewport(1100, 860);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'alabaster')`);
    await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(sampleXlsx)}, { inNewTab: true })`);
    await new Promise((r) => setTimeout(r, 260));
    const overflowXlsx = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '15_1100_alabaster_xlsx.png'));

    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'warm')`);
    await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(samplePptx)}, { inNewTab: true })`);
    await new Promise((r) => setTimeout(r, 260));
    await cdp.evalAsync(`document.querySelector('.aw-slide-notes')?.setAttribute('open', 'open')`);
    await new Promise((r) => setTimeout(r, 120));
    const overflowPptx = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '16_1100_warm_pptx.png'));

    await cdp.setViewport(390, 844);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
    await new Promise((r) => setTimeout(r, 200));
    const overflowPptxNarrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '17_390_obsidian_pptx_narrow.png'));

    await cdp.setViewport(1100, 860);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
    await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(sampleObj)}, { inNewTab: true })`);
    await new Promise((r) => setTimeout(r, 260));
    const overflow3d = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '18_1100_obsidian_3d_obj.png'));

    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'alabaster')`);
    await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(sampleIpynb)}, { inNewTab: true })`);
    await new Promise((r) => setTimeout(r, 260));
    const overflowIpynb = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '19_1100_alabaster_ipynb.png'));

    // 11. Media Studio Visual Audit (Audio Waveform Deck + Video Director Monitor + Hover Audio Preview + Settings)
    let overflowMovWide = 0;
    let overflowMovNarrow = 0;
    let overflowAudioWide = 0;
    let overflowAudioNarrow = 0;
    let movVideoWidth = 0;

    if (sampleWav) {
      // 11a. 1440px Obsidian Audio Waveform Deck (Mirror + A-B loop chip + markers + mid playhead)
      await cdp.setViewport(1440, 940);
      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
      await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(sampleWav)}, { inNewTab: true })`);
      await new Promise((r) => setTimeout(r, 450));
      await cdp.evalAsync(`(() => {
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        const aud = document.querySelector('audio.aw-audio-el');
        if (aud) { try { aud.currentTime = 2.65; } catch {} }
        mc?.setLoopRange?.(1.15, 4.35);
        document.querySelector('[data-aw-media-act="marker"]')?.click();
        if (aud) { try { aud.currentTime = 4.95; } catch {} }
        document.querySelector('[data-aw-media-act="marker"]')?.click();
        if (aud) { try { aud.currentTime = 3.2; } catch {} }
      })()`);
      await new Promise((r) => setTimeout(r, 260));
      overflowAudioWide = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      await cdp.screenshot(path.join(outDir, '24_1440_obsidian_audio_deck_ab.png'));

      // 11b. 1100px Soundwave Audio Deck (Dual-Channel L/R + 200% Gain Popover open at 165%)
      await cdp.setViewport(1100, 860);
      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'soundwave')`);
      await cdp.evalAsync(`(() => {
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        mc?.setWaveMode?.('dual');
        mc?.setGain?.(1.65);
        mc?.openVolumePopover?.();
      })()`);
      await new Promise((r) => setTimeout(r, 260));
      await cdp.screenshot(path.join(outDir, '25_1100_soundwave_audio_dual_gain.png'));

      // 11c. 1100px Alabaster Light Theme Audio Deck (Mirror)
      await cdp.evalAsync(`(() => {
        document.body.click();
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        mc?.setWaveMode?.('mirror');
        mc?.setGain?.(1.0);
        document.documentElement.setAttribute('data-aw-theme', 'alabaster');
      })()`);
      await new Promise((r) => setTimeout(r, 220));
      await cdp.screenshot(path.join(outDir, '26_1100_alabaster_audio_light.png'));

      // 11d. 390px Crystal Narrow Side-Pane Audio Deck (zero horizontal overflow!)
      await cdp.setViewport(390, 844);
      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'crystal')`);
      await new Promise((r) => setTimeout(r, 260));
      overflowAudioNarrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      await cdp.screenshot(path.join(outDir, '27_390_crystal_audio_narrow.png'));
    }

    if (sampleMov) {
      await cdp.setViewport(1440, 940);
      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
      await cdp.evalAsync(`try { localStorage.removeItem('aw_video_wave_pref_v1'); } catch {}`);
      await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(sampleMov)}, { inNewTab: true })`);
      movVideoWidth = await cdp.evalAsync(`(async () => {
        const deadline = Date.now() + 9000;
        while (Date.now() < deadline) {
          const v = document.querySelector('video.aw-video-el');
          if (v && v.videoWidth > 0) return v.videoWidth;
          await new Promise((r) => setTimeout(r, 150));
        }
        return document.querySelector('video.aw-video-el')?.videoWidth || 0;
      })()`);
      // Wait briefly for sprite sheet & bottom synced waveform to arrive
      await new Promise((r) => setTimeout(r, 900));
      await cdp.evalAsync(`(() => {
        const v = document.querySelector('video.aw-video-el');
        if (v) { try { v.currentTime = 1.25; } catch {} }
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        mc?.setLoopRange?.(0.6, 2.3);
        // Trigger hover sprite preview on scrub rail
        const scrub = document.querySelector('.aw-media-scrub');
        if (scrub) {
          const r = scrub.getBoundingClientRect();
          scrub.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + r.width * 0.62, clientY: r.top + r.height / 2, bubbles: true }));
        }
      })()`);
      await new Promise((r) => setTimeout(r, 260));
      overflowMovWide = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      await cdp.screenshot(path.join(outDir, '28_1440_obsidian_video_monitor_sprite.png'));
      await cdp.screenshot(path.join(outDir, '20_1100_obsidian_mov_player.png'));

      // 11e. 1100px Warm Theme Video Monitor (Dark backdrop + SMPTE frame counter)
      await cdp.setViewport(1100, 860);
      await cdp.evalAsync(`(() => {
        document.documentElement.setAttribute('data-aw-theme', 'warm');
        const scrub = document.querySelector('.aw-media-scrub');
        scrub?.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        mc?.toggleBackdrop?.();
        document.querySelector('[data-aw-media-act="time-toggle"]')?.click();
      })()`);
      await new Promise((r) => setTimeout(r, 240));
      await cdp.screenshot(path.join(outDir, '29_1100_warm_video_monitor_smpte.png'));

      // 11f. 390px Narrow Video Monitor (Obsidian + Crystal)
      await cdp.setViewport(390, 844);
      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
      await new Promise((r) => setTimeout(r, 240));
      overflowMovNarrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      await cdp.screenshot(path.join(outDir, '30_390_obsidian_video_narrow.png'));

      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'crystal')`);
      await new Promise((r) => setTimeout(r, 200));
      await cdp.screenshot(path.join(outDir, '21_390_crystal_mov_player.png'));
    }

    // 11g. 1100px Obsidian AE Tree 0.25s Hover Micro-Waveform Preview on WAV
    if (sampleWav) {
      await cdp.setViewport(1100, 860);
      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
      await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(summaryMd)}, { skipHistory: true })`);
      await new Promise((r) => setTimeout(r, 260));
      await cdp.evalAsync(`window.__awWorkbench.openAeTree({ fromTabMode: true })`);
      await new Promise((r) => setTimeout(r, 240));
      await cdp.evalAsync(`(() => {
        const items = Array.from(document.querySelectorAll('.aw-tree-child'));
        const wavItem = items.find((el) => (el.textContent || '').includes('对话配音采样.wav'));
        wavItem?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      })()`);
      await new Promise((r) => setTimeout(r, 520));
      await cdp.screenshot(path.join(outDir, '31_1100_obsidian_audio_hover_preview.png'));
    }

    // 11h. 1100px Alabaster Light Settings Modal showing decoupled Media Strategy on Preview tab
    await cdp.setViewport(1100, 860);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'alabaster')`);
    await cdp.evalAsync(`window.__awWorkbench.openSettingsModal('preview')`);
    await new Promise((r) => setTimeout(r, 260));
    await cdp.evalAsync(`(() => {
      const el = document.getElementById('aw-sm-media-en');
      el?.scrollIntoView({ block: 'center' });
    })()`);
    await new Promise((r) => setTimeout(r, 200));
    await cdp.screenshot(path.join(outDir, '32_1100_alabaster_settings_media.png'));
    await cdp.evalAsync(`document.getElementById('aw-sm-close')?.click()`);

    // 12. Preview real non-blocking update push card + topbar pill + Settings update ignore box at 1100px Obsidian
    await cdp.setViewport(1100, 860);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
    await cdp.evalAsync(`(() => {
      const st = window.__awWorkbench.getState();
      st.updateInfo = {
        ok: true,
        currentVersion: '0.9.0',
        latestVersion: '0.10.0',
        latestTag: 'v0.10.0',
        updateAvailable: true,
        isIgnored: false,
        shouldNotify: true,
        publishedAt: '2026-11-27T00:00:00Z',
        targetAntigravity: '2.34.x',
        htmlUrl: 'https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.10.0',
        bodySnippet: '全格式视频侧边栏直览（支持 MOV / MKV / AVI / ProRes 等自动流式转码）、轮盘触发按键自定义（中键/右键/侧键），以及温和版更新推送与按版本忽略能力。',
      };
      window.__awWorkbench.syncUpdateBadge();
    })()`);
    await new Promise((r) => setTimeout(r, 180));
    await cdp.screenshot(path.join(outDir, '22_1100_obsidian_update_push.png'));

    await cdp.evalAsync(`(() => {
      const btn = document.querySelector('#aw-wb-update-push [data-aw-upd-act="view"]');
      btn?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 320));
    await cdp.screenshot(path.join(outDir, '23_1100_obsidian_settings_update_ignore.png'));
    await cdp.evalAsync(`document.getElementById('aw-sm-close')?.click()`);

    // 13. Round 2 Visual Audit: Cross-Polarity Theme Isolation, Portrait 1080x1920 Video, Multi-Frame Annotation & Settings Panels
    let overflowPortraitWide = 0;
    let overflowPortraitNarrow = 0;
    let overflowSettingsR2Narrow = 0;
    let portraitVideoRect = null;
    let soundwaveSegAudit = null;
    let buzzwordHits = [];

    if (sampleWav) {
      // 13a. Light host CSS variables x Dark soundwave theme (controls_only vs full_panel)
      await cdp.setViewport(1100, 860);
      await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(sampleWav)}, { skipHistory: true })`);
      await new Promise((r) => setTimeout(r, 420));
      await cdp.evalAsync(`(() => {
        let st = document.getElementById('aw-audit-host-vars');
        if (!st) {
          st = document.createElement('style');
          st.id = 'aw-audit-host-vars';
          document.head.appendChild(st);
        }
        st.textContent = ':root { --background:#ffffff; --content:#faf9f5; --card:#ffffff; --popover:#ffffff; --foreground:#1c1b18; --muted-foreground:#5c5c5c; --border:rgba(28,27,24,0.12); --card-border:rgba(28,27,24,0.15); --secondary:rgba(28,27,24,0.06); --primary:#2563eb; --primary-foreground:#ffffff; }';
        document.documentElement.setAttribute('data-aw-theme', 'soundwave');
        document.documentElement.removeAttribute('data-aw-panel-scope');
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        mc?.setWaveMode?.('mirror');
        mc?.setLoopRange?.(1.1, 4.2);
      })()`);
      await new Promise((r) => setTimeout(r, 260));
      soundwaveSegAudit = await cdp.evalAsync(`(() => {
        const seg = document.querySelector('.aw-media-seg');
        const activeBtn = document.querySelector('.aw-media-seg-btn[data-active="1"]');
        const inactiveBtn = document.querySelector('.aw-media-seg-btn[data-active="0"]');
        const viewer = document.querySelector('.aw-doc-viewer');
        return {
          viewerBg: viewer ? getComputedStyle(viewer).backgroundColor : '',
          segBg: seg ? getComputedStyle(seg).backgroundColor : '',
          activeBg: activeBtn ? getComputedStyle(activeBtn).backgroundColor : '',
          activeColor: activeBtn ? getComputedStyle(activeBtn).color : '',
          inactiveColor: inactiveBtn ? getComputedStyle(inactiveBtn).color : '',
        };
      })()`);
      await cdp.screenshot(path.join(outDir, '33_1100_lighthost_soundwave_controls_only.png'));

      // 13b. Light host CSS variables x Dark soundwave theme (full_panel)
      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-panel-scope', 'full_panel')`);
      await new Promise((r) => setTimeout(r, 240));
      await cdp.screenshot(path.join(outDir, '34_1100_lighthost_soundwave_full_panel.png'));

      // 13c. Dark host CSS variables x Light alabaster theme (controls_only)
      await cdp.evalAsync(`(() => {
        const st = document.getElementById('aw-audit-host-vars');
        if (st) {
          st.textContent = ':root { --background:#0b0b0e; --content:#0e0e11; --card:#141418; --popover:#16171e; --foreground:#f2f2f5; --muted-foreground:#9296a6; --border:rgba(255,255,255,0.08); --card-border:rgba(255,255,255,0.12); --secondary:rgba(255,255,255,0.06); --primary:#669df6; --primary-foreground:#ffffff; }';
        }
        document.documentElement.setAttribute('data-aw-theme', 'alabaster');
        document.documentElement.removeAttribute('data-aw-panel-scope');
      })()`);
      await new Promise((r) => setTimeout(r, 240));
      await cdp.screenshot(path.join(outDir, '35_1100_darkhost_alabaster_controls_only.png'));

      // Clean up simulated host stylesheet
      await cdp.evalAsync(`(() => {
        document.getElementById('aw-audit-host-vars')?.remove();
        document.documentElement.removeAttribute('data-aw-panel-scope');
      })()`);
    }

    if (samplePortraitMp4) {
      // 13d. Portrait 1080x1920 Video Monitor (1440x940 Obsidian)
      await cdp.setViewport(1440, 940);
      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
      await cdp.evalAsync(`try { localStorage.removeItem('aw_video_wave_pref_v1'); } catch {}`);
      await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(samplePortraitMp4)}, { inNewTab: true })`);
      await cdp.evalAsync(`(async () => {
        const deadline = Date.now() + 9000;
        while (Date.now() < deadline) {
          const v = document.querySelector('video.aw-video-el');
          if (v && v.videoWidth > 0 && v.videoHeight > 0) return true;
          await new Promise((r) => setTimeout(r, 150));
        }
        return false;
      })()`);
      await new Promise((r) => setTimeout(r, 500));
      await cdp.evalAsync(`(() => {
        const v = document.querySelector('video.aw-video-el');
        if (v) { try { v.currentTime = 0.85; } catch {} }
      })()`);
      await new Promise((r) => setTimeout(r, 220));
      portraitVideoRect = await cdp.evalAsync(`(() => {
        const v = document.querySelector('video.aw-video-el');
        const r = v?.getBoundingClientRect();
        return r ? { w: Math.round(r.width), h: Math.round(r.height), vw: v.videoWidth, vh: v.videoHeight } : null;
      })()`);
      overflowPortraitWide = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      await cdp.screenshot(path.join(outDir, '36_1440_obsidian_portrait_video_wide.png'));

      // 13e. Portrait video zoomed via default mouse wheel + 1:1 复原 pill + Tools popover menu open
      await cdp.evalAsync(`(() => {
        const frame = document.querySelector('.aw-video-frame');
        if (frame) {
          const fr = frame.getBoundingClientRect();
          for (let i = 0; i < 3; i++) {
            frame.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: false, clientX: fr.left + fr.width * 0.5, clientY: fr.top + fr.height * 0.45, bubbles: true, cancelable: true }));
          }
        }
        document.querySelector('[data-aw-vid-act="tools-menu"]')?.click();
      })()`);
      await new Promise((r) => setTimeout(r, 220));
      await cdp.screenshot(path.join(outDir, '37_1440_obsidian_portrait_video_tools_zoom.png'));

      // Reset zoom & close tools menu, then check narrow 390px Crystal portrait video
      await cdp.evalAsync(`(() => {
        document.querySelector('[data-aw-vid-zoom-reset="1"]')?.click();
        document.body.click();
      })()`);
      await cdp.setViewport(390, 844);
      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'crystal')`);
      await new Promise((r) => setTimeout(r, 240));
      overflowPortraitNarrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      await cdp.screenshot(path.join(outDir, '38_390_crystal_portrait_video_narrow.png'));
    }

    let overflowFinderWide = 0;
    let overflowFinderNarrow = 0;
    let overflowAnnotNarrow = 0;
    let videoFloatingBtnCount = -1;

    if (sampleMov) {
      // 13f. Round 3 Unified 2-Layer Video Annotation (multiple annotations, same-frame [1-A]/[2-A] in different colors, context menu, sent history, fullscreen)
      await cdp.setViewport(1440, 940);
      await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
      await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(sampleMov)}, { inNewTab: true })`);
      await cdp.evalAsync(`(async () => {
        const deadline = Date.now() + 9000;
        while (Date.now() < deadline) {
          const v = document.querySelector('video.aw-video-el');
          if (v && v.videoWidth > 0) return true;
          await new Promise((r) => setTimeout(r, 150));
        }
        return false;
      })()`);
      await new Promise((r) => setTimeout(r, 400));

      videoFloatingBtnCount = await cdp.evalAsync(`document.querySelectorAll('.aw-video-frame .aw-video-dock, .aw-video-frame button').length`);

      await cdp.evalAsync(`(async () => {
        const v = document.querySelector('video.aw-video-el');
        if (v) { try { v.currentTime = 0.7; } catch {} }
        await new Promise((r) => setTimeout(r, 120));
        document.querySelector('[data-aw-vid-act="annotate-toggle"]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        const canvas = document.querySelector('.aw-video-annot-canvas');
        if (!canvas) return;
        const getCr = () => canvas.getBoundingClientRect();

        // Annotation #1 (Coral Red): rect [1-A] on 0.7s + lasso [1-B] on 1.9s
        document.querySelector('[data-aw-annot-tool="rect"]')?.click();
        let cr = getCr();
        canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, button: 0, clientX: cr.left + cr.width * 0.20, clientY: cr.top + cr.height * 0.22, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, button: 0, clientX: cr.left + cr.width * 0.40, clientY: cr.top + cr.height * 0.50, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, button: 0, clientX: cr.left + cr.width * 0.40, clientY: cr.top + cr.height * 0.50, bubbles: true }));
        await new Promise((r) => setTimeout(r, 60));
        const n1 = document.querySelectorAll('.aw-annot-card-note')[0];
        if (n1) {
          n1.value = '左侧前景边缘略暗，建议局部提亮并柔和轮廓';
          n1.dispatchEvent(new Event('input', { bubbles: true }));
        }

        // Move to 1.9s and add lasso_curve [1-B] to Annotation #1
        if (v) { try { v.currentTime = 1.9; } catch {} }
        await new Promise((r) => setTimeout(r, 120));
        document.querySelector('[data-aw-annot-tool="lasso_curve"]')?.click();
        cr = getCr();
        const cx = cr.left + cr.width * 0.46;
        const cy = cr.top + cr.height * 0.54;
        for (let i = 0; i <= 16; i++) {
          const ang = (i / 16) * Math.PI * 2;
          const evType = i === 0 ? 'pointerdown' : i === 16 ? 'pointerup' : 'pointermove';
          canvas.dispatchEvent(new PointerEvent(evType, { pointerId: 12, button: 0, clientX: cx + Math.cos(ang) * 62, clientY: cy + Math.sin(ang) * 44, bubbles: true }));
        }

        // Annotation #2 (Teal Cyan) on SAME frame 1.9s: note-first + arrow [2-A]
        document.querySelector('[data-aw-annot-act="new"]')?.click();
        await new Promise((r) => setTimeout(r, 60));
        const n2 = document.querySelectorAll('.aw-annot-card-note')[1];
        if (n2) {
          n2.value = '右上角色彩过渡有断层，需补做渐变平滑';
          n2.dispatchEvent(new Event('input', { bubbles: true }));
        }
        document.querySelector('[data-aw-annot-tool="arrow"]')?.click();
        cr = getCr();
        canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 13, button: 0, clientX: cr.left + cr.width * 0.76, clientY: cr.top + cr.height * 0.30, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 13, button: 0, clientX: cr.left + cr.width * 0.64, clientY: cr.top + cr.height * 0.52, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 13, button: 0, clientX: cr.left + cr.width * 0.64, clientY: cr.top + cr.height * 0.52, bubbles: true }));
        const sc = document.querySelector('.aw-doc-scroll');
        if (sc) sc.scrollTop = 0;
      })()`);
      await new Promise((r) => setTimeout(r, 240));
      await cdp.screenshot(path.join(outDir, '39_1440_obsidian_video_multiframe_annot.png'));

      // 44. Select shape & open themed right-click context menu on [2-A]
      await cdp.evalAsync(`(async () => {
        const sc = document.querySelector('.aw-doc-scroll');
        if (sc) sc.scrollTop = 0;
        const canvas = document.querySelector('.aw-video-annot-canvas');
        const cr = canvas?.getBoundingClientRect();
        if (!canvas || !cr) return;
        document.querySelector('[data-aw-annot-tool="select"]')?.click();
        await new Promise((r) => setTimeout(r, 60));
        const tx = cr.left + cr.width * 0.70;
        const ty = cr.top + cr.height * 0.41;
        canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 14, button: 0, clientX: tx, clientY: ty, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 14, button: 0, clientX: tx, clientY: ty, bubbles: true }));
        await new Promise((r) => setTimeout(r, 60));
        canvas.dispatchEvent(new MouseEvent('contextmenu', { clientX: tx, clientY: ty, bubbles: true, cancelable: true }));
      })()`);
      await new Promise((r) => setTimeout(r, 200));
      await cdp.screenshot(path.join(outDir, '44_1440_obsidian_r3_annot_ctx_menu.png'));

      // 45. Close context menu, send annotations via unified bottom button, expand 已发送 history
      await cdp.evalAsync(`(async () => {
        document.body.click();
        await new Promise((r) => setTimeout(r, 60));
        document.querySelector('[data-aw-vid-act="capture-ai"]')?.click();
        await new Promise((r) => setTimeout(r, 320));
        document.querySelector('[data-aw-sent-toggle]')?.click();
      })()`);
      await new Promise((r) => setTimeout(r, 220));
      await cdp.screenshot(path.join(outDir, '45_1440_obsidian_r3_annot_sent_history.png'));

      // Restore all back to pending & verify 390px narrow annotation notebook
      await cdp.evalAsync(`document.querySelector('[data-aw-sent-restore-all]')?.click()`);
      await cdp.setViewport(390, 844);
      await new Promise((r) => setTimeout(r, 220));
      overflowAnnotNarrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      await cdp.screenshot(path.join(outDir, '52_390_obsidian_r3_annot_narrow.png'));

      // 46 & 47. Fullscreen Cinema Mode (controls visible + clean idle auto-hidden state) at 1440x940
      await cdp.setViewport(1440, 940);
      await cdp.evalAsync(`(() => {
        document.querySelector('[data-aw-vid-act="annotate-toggle"]')?.click();
        const st = document.querySelector('.aw-video-stage');
        if (st) st.requestFullscreen = () => Promise.reject(new Error('audit window fallback'));
        document.querySelector('[data-aw-vid-act="fullscreen"]')?.click();
      })()`);
      await new Promise((r) => setTimeout(r, 260));
      await cdp.screenshot(path.join(outDir, '46_1440_obsidian_r3_fullscreen_controls.png'));

      await cdp.evalAsync(`(() => {
        const mc = window.__awWorkbench?.getState?.()?.docViewerInstance?.getMediaController?.();
        mc?.setFullscreenIdleForTest?.(true);
      })()`);
      await new Promise((r) => setTimeout(r, 320));
      await cdp.screenshot(path.join(outDir, '47_1440_obsidian_r3_fullscreen_idle_clean.png'));

      // Exit fullscreen cleanly
      await cdp.evalAsync(`(() => {
        const mc = window.__awWorkbench?.getState?.()?.docViewerInstance?.getMediaController?.();
        mc?.exitFullscreen?.();
      })()`);
      await new Promise((r) => setTimeout(r, 150));
    }

    // 48, 49, 51, 62, 63. Global File Finder Modal + Custom enhanceSelect Dropdown (1440 Obsidian, 1100 LightHost x Soundwave, 390 Crystal)
    let overflowFinderSelectWide = 0;
    let overflowFinderSelectNarrow = 0;
    await cdp.setViewport(1440, 940);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-click-motion', '1')`);
    await cdp.evalAsync(`window.__awWorkbench.openFileFinderModal()`);
    await cdp.evalAsync(`(async () => {
      const end = Date.now() + 4000;
      while (Date.now() < end && !document.querySelector('.aw-finder-card')) {
        await new Promise((r) => setTimeout(r, 60));
      }
    })()`);
    await new Promise((r) => setTimeout(r, 200));
    overflowFinderWide = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '48_1440_obsidian_r3_file_finder_wide.png'));

    // 62. Open custom enhanceSelect dropdown (.aw-cselect-pop) inside Global File Finder
    await cdp.evalAsync(`(() => {
      const triggers = document.querySelectorAll('.aw-finder-modal .aw-cselect-trigger');
      (triggers[1] || triggers[0])?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 200));
    overflowFinderSelectWide = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '62_1440_obsidian_r5_finder_custom_select.png'));
    await cdp.evalAsync(`document.querySelector('.aw-finder-modal')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    await new Promise((r) => setTimeout(r, 180));

    // Cross-polarity: Light host CSS variables x Soundwave dark modal + Video category active
    await cdp.setViewport(1100, 860);
    await cdp.evalAsync(`(() => {
      let st = document.getElementById('aw-audit-host-vars');
      if (!st) { st = document.createElement('style'); st.id = 'aw-audit-host-vars'; document.head.appendChild(st); }
      st.textContent = ':root { --background:#f6f7fb; --content:#ffffff; --card:#ffffff; --popover:#ffffff; --foreground:#111827; --muted-foreground:#6b7280; --border:rgba(15,23,42,0.12); --card-border:rgba(15,23,42,0.16); --secondary:rgba(15,23,42,0.05); --primary:#2563eb; --primary-foreground:#ffffff; }';
      document.documentElement.setAttribute('data-aw-theme', 'soundwave');
      document.querySelector('.aw-finder-backdrop')?.setAttribute('data-aw-theme', 'soundwave');
      document.querySelector('[data-aw-ff-cat="video"]')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 260));
    await cdp.screenshot(path.join(outDir, '49_1100_lighthost_soundwave_r3_file_finder.png'));

    // Narrow 390px Crystal File Finder (all categories + custom dropdown)
    await cdp.setViewport(390, 844);
    await cdp.evalAsync(`(() => {
      document.getElementById('aw-audit-host-vars')?.remove();
      document.documentElement.setAttribute('data-aw-theme', 'crystal');
      document.querySelector('.aw-finder-backdrop')?.setAttribute('data-aw-theme', 'crystal');
      document.querySelector('[data-aw-ff-cat="all"]')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 260));
    overflowFinderNarrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '51_390_crystal_r3_file_finder_narrow.png'));
    await cdp.evalAsync(`(() => {
      const triggers = document.querySelectorAll('.aw-finder-modal .aw-cselect-trigger');
      (triggers[2] || triggers[0])?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 200));
    overflowFinderSelectNarrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '63_390_crystal_r5_finder_custom_select_narrow.png'));
    await cdp.evalAsync(`document.querySelector('[data-aw-ff-act="close"]')?.click()`);
    await new Promise((r) => setTimeout(r, 200));

    // 53. Cross-polarity: Dark host x Light Alabaster Settings Modal (新独立「内容预览」分栏与快进退步进区)
    await cdp.setViewport(1100, 860);
    await cdp.evalAsync(`(() => {
      let st = document.getElementById('aw-audit-host-vars');
      if (!st) { st = document.createElement('style'); st.id = 'aw-audit-host-vars'; document.head.appendChild(st); }
      st.textContent = ':root { --background:#0b0b0e; --content:#0e0e11; --card:#141418; --popover:#16171e; --foreground:#f2f2f5; --muted-foreground:#9296a6; --border:rgba(255,255,255,0.08); --card-border:rgba(255,255,255,0.12); --secondary:rgba(255,255,255,0.06); --primary:#669df6; --primary-foreground:#ffffff; }';
      document.documentElement.setAttribute('data-aw-theme', 'alabaster');
    })()`);
    await cdp.evalAsync(`window.__awWorkbench.openSettingsModal('preview')`);
    await new Promise((r) => setTimeout(r, 240));
    await cdp.evalAsync(`(() => {
      document.querySelector('.aw-settings-backdrop')?.setAttribute('data-aw-theme', 'alabaster');
      document.getElementById('aw-sm-media-play-rec')?.scrollIntoView({ block: 'center' });
    })()`);
    await new Promise((r) => setTimeout(r, 200));
    await cdp.screenshot(path.join(outDir, '53_1100_darkhost_alabaster_r4_settings_preview_shortcuts.png'));
    await cdp.evalAsync(`(() => {
      document.getElementById('aw-sm-close')?.click();
      document.getElementById('aw-audit-host-vars')?.remove();
    })()`);

    // 54-61. New Fullscreen Dual-Layer Audit (bottom horizontal bar, right 48px vertical bar, decoupled panel, drawn inline note + drag, cross-polarity & 390px narrow)
    let r4FsAudit = null;
    let overflowFsWide = 0;
    let overflowFsNarrow = 0;
    if (sampleMov) {
      await cdp.setViewport(1440, 940);
      await cdp.evalAsync(`window.__awWorkbench.openFile(${JSON.stringify(sampleMov)}, { skipHistory: true })`);
      await cdp.evalAsync(`(async () => {
        const deadline = Date.now() + 9000;
        while (Date.now() < deadline) {
          const v = document.querySelector('video.aw-video-el');
          if (v && v.videoWidth > 0) return true;
          await new Promise((r) => setTimeout(r, 120));
        }
        return false;
      })()`);
      await new Promise((r) => setTimeout(r, 260));

      // 54. 1440x940 Obsidian: Fullscreen Default Bottom Horizontal Compact Toolbar (expanded)
      await cdp.evalAsync(`(() => {
        document.documentElement.setAttribute('data-aw-theme', 'obsidian');
        document.documentElement.setAttribute('data-aw-click-motion', '1');
        const st = document.querySelector('.aw-video-stage');
        if (st) st.requestFullscreen = () => Promise.reject(new Error('audit window fallback'));
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        if (mc) {
          mc.setFullscreenConfig?.({
            videoFullscreenStripSide: 'bottom',
            videoFullscreenStripOffset: 0.5,
            videoFullscreenToolbarCollapsed: false,
            videoFullscreenStripPinned: false,
            videoFullscreenStripOpacity: 0.92,
          });
          mc.enterFullscreen?.();
        }
      })()`);
      await new Promise((r) => setTimeout(r, 260));
      overflowFsWide = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      await cdp.screenshot(path.join(outDir, '54_1440_obsidian_r5_fs_bottom_bar.png'));

      // 55. 1440x940 Obsidian: Fullscreen Right 48px Narrow Vertical Toolbar + Draw Palette
      await cdp.evalAsync(`(() => {
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        if (mc) {
          mc.setFsToolbarEdge?.('right', 0.5, { persist: false });
          mc.setAnnotMode?.(true);
        }
      })()`);
      await new Promise((r) => setTimeout(r, 240));
      await cdp.screenshot(path.join(outDir, '55_1440_obsidian_r5_fs_right_vertical.png'));

      // 57. 1440x940 Obsidian: Fullscreen Decoupled Draggable Annotation Panel Expanded
      await cdp.evalAsync(`(() => {
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        mc?.setFsToolbarEdge?.('bottom', 0.5, { persist: false });
        mc?.setFsAnnotPanelOpen?.(true);
      })()`);
      await new Promise((r) => setTimeout(r, 260));
      await cdp.screenshot(path.join(outDir, '57_1440_obsidian_r5_fs_annot_panel.png'));

      // 58. 1440x940 Obsidian: Draw a shape -> Auto-pop Inline Note -> Live Type -> Drag Inline Note
      await cdp.evalAsync(`(async () => {
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        mc?.setFsAnnotPanelOpen?.(false);
        await new Promise((r) => setTimeout(r, 220));
        const canvas = document.querySelector('.aw-video-annot-canvas');
        if (!canvas) return;
        const cr = canvas.getBoundingClientRect();
        document.querySelector('.aw-fs-draw-palette [data-aw-annot-tool="rect"]')?.click();
        canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 41, button: 0, clientX: cr.left + cr.width * 0.25, clientY: cr.top + cr.height * 0.26, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 41, button: 0, clientX: cr.left + cr.width * 0.50, clientY: cr.top + cr.height * 0.52, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 41, button: 0, clientX: cr.left + cr.width * 0.50, clientY: cr.top + cr.height * 0.52, bubbles: true }));
        await new Promise((r) => setTimeout(r, 140));
        const inp = document.querySelector('.aw-fs-inline-input');
        if (inp) {
          inp.value = '全屏画完即弹行内输入框（支持自由拖动）';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const dragHead = document.querySelector('[data-aw-fs-inline-drag="1"]');
        if (dragHead) {
          const hr = dragHead.getBoundingClientRect();
          dragHead.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 42, button: 0, clientX: hr.left + 30, clientY: hr.top + 10, bubbles: true }));
          dragHead.dispatchEvent(new PointerEvent('pointermove', { pointerId: 42, button: 0, clientX: hr.left + 110, clientY: hr.top - 24, bubbles: true }));
          dragHead.dispatchEvent(new PointerEvent('pointerup', { pointerId: 42, button: 0, clientX: hr.left + 110, clientY: hr.top - 24, bubbles: true }));
        }
      })()`);
      await new Promise((r) => setTimeout(r, 220));
      r4FsAudit = await cdp.evalAsync(`(() => {
        const stage = document.querySelector('.aw-video-stage');
        const tb = document.querySelector('.aw-fs-toolbar');
        const inlineEl = document.querySelector('.aw-fs-inline-note');
        const sr = stage?.getBoundingClientRect();
        const ir = inlineEl?.getBoundingClientRect();
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        return {
          toolbarEdge: tb?.getAttribute('data-edge') || '',
          inlineVisible: Boolean(inlineEl && !inlineEl.hidden && ir && ir.width > 80),
          inlineInsideStage: Boolean(sr && ir && ir.left >= sr.left - 1 && ir.right <= sr.right + 1 && ir.top >= sr.top - 1 && ir.bottom <= sr.bottom + 1),
          dbg: mc?.getDebugState?.() || null,
        };
      })()`);
      await cdp.screenshot(path.join(outDir, '58_1440_obsidian_r5_fs_inline_note_dragged.png'));

      // 59. 1100x860 Cross-Polarity: Light Host x Dark Obsidian Fullscreen + Inline Note
      await cdp.setViewport(1100, 860);
      await cdp.evalAsync(`(() => {
        let st = document.getElementById('aw-audit-host-vars');
        if (!st) { st = document.createElement('style'); st.id = 'aw-audit-host-vars'; document.head.appendChild(st); }
        st.textContent = ':root { --background:#f7f8fb; --content:#ffffff; --card:#ffffff; --popover:#ffffff; --foreground:#111827; --muted-foreground:#6b7280; --border:rgba(15,23,42,0.12); --card-border:rgba(15,23,42,0.16); --secondary:rgba(15,23,42,0.06); --primary:#2563eb; --primary-foreground:#ffffff; }';
        document.documentElement.setAttribute('data-aw-theme', 'obsidian');
        document.documentElement.removeAttribute('data-aw-panel-scope');
      })()`);
      await new Promise((r) => setTimeout(r, 220));
      await cdp.screenshot(path.join(outDir, '59_1100_lighthost_obsidian_r5_fs_cross_polarity.png'));

      // 60. 1100x860 Cross-Polarity: Dark Host x Light Alabaster Fullscreen + Inline Note
      await cdp.evalAsync(`(() => {
        const st = document.getElementById('aw-audit-host-vars');
        if (st) {
          st.textContent = ':root { --background:#0b0b0e; --content:#0e0e11; --card:#141418; --popover:#16171e; --foreground:#f2f2f5; --muted-foreground:#9296a6; --border:rgba(255,255,255,0.08); --card-border:rgba(255,255,255,0.12); --secondary:rgba(255,255,255,0.06); --primary:#669df6; --primary-foreground:#ffffff; }';
        }
        document.documentElement.setAttribute('data-aw-theme', 'alabaster');
      })()`);
      await new Promise((r) => setTimeout(r, 220));
      await cdp.screenshot(path.join(outDir, '60_1100_darkhost_alabaster_r5_fs_cross_polarity.png'));

      // 61. 390x844 Narrow Fullscreen Bottom Toolbar + Inline Note (zero horizontal overflow)
      await cdp.setViewport(390, 844);
      await cdp.evalAsync(`(() => {
        document.getElementById('aw-audit-host-vars')?.remove();
        document.documentElement.setAttribute('data-aw-theme', 'obsidian');
      })()`);
      await new Promise((r) => setTimeout(r, 260));
      overflowFsNarrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      await cdp.screenshot(path.join(outDir, '61_390_obsidian_r5_fs_narrow.png'));

      await cdp.evalAsync(`(() => {
        const mc = window.__awWorkbench.getState().docViewerInstance?.getMediaController?.();
        mc?.exitFullscreen?.();
      })()`);
      await new Promise((r) => setTimeout(r, 160));
    }

    // 13g. Round 2 Settings Modal: Preset Category Capsules + Appearance Scope/ClickMotion/FFmpeg Card + Missing-FFmpeg State + Narrow 390px
    await cdp.setViewport(1100, 860);
    await cdp.evalAsync(`document.documentElement.setAttribute('data-aw-theme', 'obsidian')`);
    await cdp.evalAsync(`window.__awWorkbench.openSettingsModal('categories')`);
    await new Promise((r) => setTimeout(r, 280));
    await cdp.evalAsync(`(() => {
      const bar = document.getElementById('aw-sm-preset-bar');
      bar?.scrollIntoView({ block: 'center' });
    })()`);
    await new Promise((r) => setTimeout(r, 180));
    await cdp.screenshot(path.join(outDir, '40_1100_obsidian_settings_preset_cats.png'));

    await cdp.evalAsync(`(() => {
      document.querySelector('[data-aw-sm-tab="storage"]')?.click();
      setTimeout(() => {
        document.querySelector('[data-aw-theme-card="soundwave"]')?.click();
        document.getElementById('aw-sm-row-panel-scope')?.scrollIntoView({ block: 'center' });
      }, 60);
    })()`);
    await new Promise((r) => setTimeout(r, 280));
    await cdp.screenshot(path.join(outDir, '41_1100_obsidian_settings_appear_ffmpeg.png'));

    // Simulate FFmpeg missing state in Alabaster light theme via temporary fetch wrapper on /api/status
    await cdp.evalAsync(`document.getElementById('aw-sm-close')?.click()`);
    await cdp.evalAsync(`(() => {
      window.__origAuditFetch = window.fetch;
      window.fetch = async (url, init) => {
        const resp = await window.__origAuditFetch(url, init);
        if (String(url).includes('/api/status')) {
          const data = await resp.json();
          data.ffmpegStatus = {
            ok: true,
            available: false,
            source: 'missing',
            supported: true,
            managedBytes: 0,
            downloading: false,
            step: '',
            percent: 0,
            downloadedBytes: 0,
            totalBytes: 0,
            error: '',
          };
          return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return resp;
      };
      document.documentElement.setAttribute('data-aw-theme', 'alabaster');
    })()`);
    await cdp.evalAsync(`window.__awWorkbench.openSettingsModal('storage')`);
    await new Promise((r) => setTimeout(r, 280));
    await cdp.evalAsync(`(() => {
      document.getElementById('aw-sm-ffmpeg-group')?.scrollIntoView({ block: 'center' });
    })()`);
    await new Promise((r) => setTimeout(r, 180));
    await cdp.screenshot(path.join(outDir, '42_1100_alabaster_settings_ffmpeg_missing.png'));
    await cdp.evalAsync(`(() => { if (window.__origAuditFetch) { window.fetch = window.__origAuditFetch; delete window.__origAuditFetch; } })()`);

    // Scan rendered modal text for banned buzzwords across ALL 4 tabs
    buzzwordHits = await cdp.evalAsync(`(() => {
      const re = /微控岛|快注条|控制舱|原生视图|检视|台账|入库|落库|中枢|赋能|闭环|抓手|席位|心智|感知|沉浸式|颗粒度|组合拳|打通|沉淀|压印|铭刻|凝结|唤醒|灵动|丝滑|阻尼|呼吸感|微交互|涟漪/g;
      const hits = [];
      for (const tab of ['modes', 'categories', 'preview', 'storage']) {
        document.querySelector('[data-aw-sm-tab="' + tab + '"]')?.click();
        const txt = document.querySelector('.aw-settings-modal')?.textContent || '';
        const m = txt.match(re);
        if (m) hits.push({ tab, words: Array.from(new Set(m)) });
      }
      return hits;
    })()`);

    // 390px narrow Settings Modal Round 4 preview tab + storage check
    await cdp.setViewport(390, 844);
    await cdp.evalAsync(`(() => {
      document.documentElement.setAttribute('data-aw-theme', 'obsidian');
      document.querySelector('[data-aw-sm-tab="preview"]')?.click();
      document.getElementById('aw-sm-media-play-rec')?.scrollIntoView({ block: 'center' });
    })()`);
    await new Promise((r) => setTimeout(r, 240));
    const overflowSettingsPreviewNarrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '56_390_obsidian_r4_settings_preview_narrow.png'));
    await cdp.evalAsync(`(() => {
      document.querySelector('[data-aw-sm-tab="storage"]')?.click();
      document.getElementById('aw-sm-row-click-motion')?.scrollIntoView({ block: 'center' });
    })()`);
    await new Promise((r) => setTimeout(r, 240));
    overflowSettingsR2Narrow = await cdp.evalAsync(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
    await cdp.screenshot(path.join(outDir, '43_390_obsidian_settings_r2_narrow.png'));
    await cdp.evalAsync(`document.getElementById('aw-sm-close')?.click()`);

    const overflows = {
      overflowBilateral,
      overflowTree,
      overflowSettings,
      overflowSettingsCompat,
      overflowDirView,
      overflowDocxNarrow,
      overflowXlsx,
      overflowPptx,
      overflowPptxNarrow,
      overflow3d,
      overflowIpynb,
      overflowMovWide,
      overflowMovNarrow,
      overflowAudioWide,
      overflowAudioNarrow,
      overflowPortraitWide,
      overflowPortraitNarrow,
      overflowSettingsR2Narrow,
      overflowSettingsPreviewNarrow,
      overflowFinderWide,
      overflowFinderNarrow,
      overflowFinderSelectWide,
      overflowFinderSelectNarrow,
      overflowAnnotNarrow,
      overflowFsWide,
      overflowFsNarrow,
    };

    const report = {
      ok: true,
      outDir,
      hiddenCheckHome,
      ...overflows,
      videoFloatingBtnCount,
      movVideoWidth,
      portraitVideoRect,
      soundwaveSegAudit,
      r4FsAudit,
      buzzwordHits,
      consoleErrors: cdp.errors,
    };
    console.log(JSON.stringify(report, null, 2));

    const badOverflows = Object.entries(overflows).filter(([, v]) => Number(v) > 0);
    if (badOverflows.length > 0) {
      throw new Error(`Horizontal overflow detected: ${JSON.stringify(badOverflows)}`);
    }
    if (buzzwordHits.length > 0) {
      throw new Error(`Banned buzzwords detected in UI: ${JSON.stringify(buzzwordHits)}`);
    }
    if (cdp.errors.length > 0) {
      throw new Error(`Console/runtime errors detected: ${cdp.errors.join('; ')}`);
    }
    if (r4FsAudit && (!r4FsAudit.inlineVisible || !r4FsAudit.inlineInsideStage)) {
      throw new Error(`Fullscreen inline note audit failed: ${JSON.stringify(r4FsAudit)}`);
    }
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(t); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    await inst.stop();
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
}

function tmpDirOr(p) { return p; }

void runAudit().catch((e) => {
  console.error(e);
  process.exit(1);
});
