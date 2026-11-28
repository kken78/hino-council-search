// index.mjs — 抽出テキストを発言分割し、発言索引（年別の index/<year>.json＋目録）/ gian.json / proceedings.json を生成。
// toc.json の indexed フラグ（全文検索可能か）も更新する。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { splitSpeeches, extractGian, extractGianFromToc, detectAgendaRef, guessKind, stripPageHeads, stripPara, speechText } from "./lib/speech.mjs";
import { textKey, isTocPdf } from "./lib/keys.mjs";
import { dateFromName } from "./lib/dates.mjs";
import { parseDay, aisatsuSegment } from "./lib/proceedings.mjs";
import { writeIndex } from "./lib/data.mjs";
import { readLedger, applyLedger, readShitsugiLedger, applyShitsugiLedger, readAisatsuLedger, insertAisatsuLedger } from "./lib/ledger.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA = join(__dirname, "../public/data");
const TEXT_DIR = join(__dirname, "../data/text");
const MEET = join(DATA, "meetings.json");

// 一般質問の質問者を議事日程から推定（best-effort）。
// 会議冒頭「出席議員（N名）」名簿から 氏名→「N番」マップを作る。
function buildSeatMap(raw) {
  const map = {};
  const start = raw.search(/出席議員[（(]/);
  if (start < 0) return map;
  const rest = raw.slice(start);
  const endRel = rest.search(/欠席|遅刻|途中退席|[2２]．/);
  const block = rest.slice(0, endRel > 0 ? endRel : 400);
  const re = /([0-9０-９]+)\s*番\s*([^0-9０-９]+?)(?=[0-9０-９]+\s*番|$)/g;
  let x;
  while ((x = re.exec(block))) {
    const no = x[1].replace(/[０-９]/g, d => "０１２３４５６７８９".indexOf(d)) + "番";
    const name = x[2].replace(/[\s　・]/g, "").trim();
    if (name.length >= 2 && name.length <= 6) map[name] = no;
  }
  return map;
}

function detectIppan(raw) {
  const head = raw.split(/会議の概要/)[0] || "";
  const i = head.indexOf("一般質問");
  if (i < 0) return [];
  const block = head.slice(i);
  const out = [];
  const seen = new Set();
  const re = /[0-9０-９]{1,2}\s*番[\s　、,]*([一-龥々]{2,4})[\s　]*([一-龥々]{0,4})[\s　]*君/g;
  let m;
  while ((m = re.exec(block))) {
    const member = (m[1] + m[2]).replace(/[\s　]/g, "");
    if (member.length < 2 || seen.has(member)) continue;
    seen.add(member);
    out.push({ member, theme: "" });
  }
  return out;
}

function run() {
  const meetings = JSON.parse(readFileSync(MEET, "utf8"));
  const ledger = readLedger(); // 一般質問の台帳（人が確認したもの。README「一般質問の構造の決まり」）
  const shitsugiLedger = readShitsugiLedger(); // 質疑の台帳（人が確認したもの。README「質疑の構造の決まり」）
  const aisatsuLedger = readAisatsuLedger(); // 挨拶の名指しの表（依頼者が発言の ID を名指ししたもの。README の proceedings.json の aisatsu）
  const aisatsuAdded = [], aisatsuErrors = [];
  let ledgerSegs = 0, ledgerQs = 0, shitsugiSegs = 0, shitsugiRows = 0;
  const index = [];
  const gian = {};
  const proceedings = {};
  const indexedIds = new Set();
  const carried = []; // 自会議の議案に無い採決（9月付託→12月採決の決算など）。後で前の会議へ結びつける

  for (const [mi, m] of meetings.entries()) {
    const agendaMap = new Map();
    const ippanMap = new Map();
    const days = []; // 審議構造の解析用：日ごとの発言列

    // 目次PDFから正式な議案件名マップを作る（最も正確なソース）
    const tocTitles = {};
    for (const pdf of m.pdfs) {
      if (!/mokuji|目次/i.test(pdf.url + " " + (pdf.label || ""))) continue;
      const tkey = textKey(m.id, pdf);
      const tpath = join(TEXT_DIR, tkey + ".txt");
      if (!existsSync(tpath)) continue;
      Object.assign(tocTitles, extractGianFromToc(readFileSync(tpath, "utf8")));
    }

    for (const pdf of m.pdfs) {
      const key = textKey(m.id, pdf);
      const txtPath = join(TEXT_DIR, key + ".txt");
      if (!existsSync(txtPath)) continue;
      const raw = stripPageHeads(readFileSync(txtPath, "utf8")); // 段落の印 U+2029 を含む
      const plain = stripPara(raw); // 印を除いたもの（議事日程・名簿の読み取り用）
      const seatMap = buildSeatMap(plain); // 氏名→「N番」（その日の名簿）

      for (const g of extractGian(plain)) if (!agendaMap.has(g.no)) agendaMap.set(g.no, g);
      for (const ip of detectIppan(plain)) if (!ippanMap.has(ip.member)) ippanMap.set(ip.member, ip);

      const speeches = splitSpeeches(raw);
      const dateTag = key.slice(m.id.length + 1); // 本文は日付、目次はファイル名（scripts/lib/keys.mjs の textKey と同じ。目次に日付が付いていても本文と sid が重ならない）
      const day = [];
      const isToc = isTocPdf(pdf);
      const date = isToc ? null : (pdf.date || dateFromName(m));
      if (!isToc) days.push({ date, day });
      speeches.forEach((s, i) => {
        if (!s.text) return;
        indexedIds.add(m.id);
        const e = {
          sid: `${m.id}_${dateTag}_${String(i).padStart(4, "0")}`,
          meetingId: m.id, meeting: m.name, type: m.type, year: m.year, era: m.era,
          date, pdf: pdf.url, role: (/(^[0-9０-９]*番$|^番$)/.test(s.role) ? (seatMap[s.name] || s.role) : s.role), name: s.name,
          agendaRef: detectAgendaRef(stripPara(s.text)), text: speechText(s.text),
        };
        index.push(e);
        // 審議構造の解析には改行の無い文字を渡す（段落の区切りで解析の結果を変えない）
        day.push({ i, sid: e.sid, role: e.role, name: e.name, text: e.text.replace(/\n/g, "") });
      });
    }
    // 目次の件名で上書き（目次が正）＋目次にしかない議案を追加。区分も正しい件名で再判定。
    for (const no in tocTitles) {
      const title = tocTitles[no];
      agendaMap.set(no, { no, kind: guessKind(no + title), title });
    }
    // 継続審査後の再上程は件名が「（〇〇を求める請願）について」になるので、元の件名にそろえる（80字で切れている場合も）
    for (const a of agendaMap.values()) if (/^[（(]/.test(a.title)) a.title = a.title.replace(/^[（(]/, "").replace(/[）)]について$/, "");
    // 決議の番号表記ゆれを統合：決議案第◯号があれば、同一件名の議第◯号/議案第◯号を除去
    const decTitles = new Set([...agendaMap.values()].filter(x=>/^決議案第/.test(x.no)).map(x=>x.title));
    for (const [no, x] of [...agendaMap]) {
      if (/^(議第|議案第)/.test(no) && decTitles.has(x.title)) agendaMap.delete(no);
    }
    const agenda = [...agendaMap.values()].sort((a, b) => {
      const n = x => parseInt(String(x.no).replace(/\D/g, ""), 10) || 0;
      return n(a) - n(b);
    });
    // 審議構造（挨拶・一般質問・議案質疑・委員長報告・討論・提案説明・採決）。gian には任意項目として要約を足す（既存項目は不変）。
    // 会議の初日と最終日（挨拶の決まりに使う。日付が無いときは会議録の並び）
    const dates = days.map((d) => d.date).filter(Boolean).sort();
    const segments = days.flatMap(({ date, day }, i) => parseDay(day, {
      date, agenda,
      first: date ? date === dates[0] : i === 0,
      last: date ? date === dates[dates.length - 1] : i === days.length - 1,
    }));
    // 挨拶の名指しの表の発言を、挨拶の区切りとして足す（ほかの区切りに入っている発言、決まりで拾われた発言は誤り）
    {
      const r = insertAisatsuLedger(segments, days, aisatsuLedger, (sp, a, o) => aisatsuSegment(sp, a, { ...o, pdf: null }));
      aisatsuAdded.push(...r.added); aisatsuErrors.push(...r.errors);
    }
    // 一般質問の区切りに台帳があれば、問いごとの構造（questions）・議長の注意（chair）を足し、方式と題を台帳から作る
    for (const s of segments) if (s.kind === "ippan" && applyLedger(s, ledger)) { ledgerSegs++; ledgerQs += s.questions.length; }
    // 質疑の区切りに台帳があれば、議案ごとの発言と答弁（parts）・議長の注意（chair）を足し、bills を台帳にそろえる
    for (const s of segments) if (s.kind === "shitsugi" && applyShitsugiLedger(s, shitsugiLedger)) { shitsugiSegs++; shitsugiRows += s.parts.length; }
    if (segments.length) proceedings[m.id] = { segments };
    const byNo = new Map(agenda.map((a) => [a.no, a]));
    for (const s of segments) {
      if (s.kind === "vote") for (const b of s.bills) {
        const a = byNo.get(b);
        if (a) { a.result = s.result; if (s.method) a.method = s.method; }
        // 範囲上程の件名（「…ほか6件」）は個々の件名ではないので、番号だけで照合する
        carried.push({ mi, mid: m.id, b, s, title: a && !/ほか[0-9０-９]+件$/.test(a.title) ? a.title : null });
      }
      if (s.kind === "report" && s.committee) for (const b of s.bills) { const a = byNo.get(b); if (a && !a.committee) a.committee = s.committee; }
    }
    const sq = (x) => x.replace(/[\s　]/g, "");
    for (const s of segments.filter((x) => x.kind === "ippan")) {
      let ip = [...ippanMap.values()].find((x) => sq(x.member) === sq(s.member));
      if (!ip) { ip = { member: s.member, theme: "" }; ippanMap.set(s.member, ip); } // 議事日程から漏れた質問者を補う
      if (s.seat) ip.seat = s.seat;
      if (s.style) ip.style = s.style;
      if (s.topics && s.topics.length) ip.topics = s.topics.map(({ n, title, src }) => ({ n, title, src }));
    }
    gian[m.id] = { agenda, ippan: [...ippanMap.values()] };
  }

  // 前の会議（meetings は新しい順なので後ろ側）で付託され、この会議で採決された議案。直近3会議まで遡る。
  // 番号は年で振り直されるため、この会議の議案一覧にも載っている場合は件名の一致も条件にする。
  const sqT = (x) => (x || "").replace(/[\s　]/g, "").replace(/ほか[0-9０-９]+件$/, "");
  for (const { mi, mid, b, s, title } of carried) {
    for (let k = mi + 1; k <= mi + 3 && k < meetings.length; k++) {
      const a = (gian[meetings[k].id] || { agenda: [] }).agenda.find((x) => x.no === b);
      if (!a) continue;
      if (title && !(sqT(a.title).startsWith(sqT(title)) || sqT(title).startsWith(sqT(a.title)))) break;
      if (!a.result) { a.result = s.result; if (s.method) a.method = s.method; a.decidedIn = mid; }
      break;
    }
  }

  // 範囲上程の件名（「議第62号から議第68号まで（令和５年度日野町一般会計歳入歳出決算についてほか６件）」）しか無い議案は、
  // 同じ議案が上程された前の会議（9月付託→12月認定の決算など。直近3会議まで遡る）の、番号ごとの件名にする。
  // 前の会議で、範囲のすべての番号に件名があり、範囲の最初の番号の件名が範囲上程の件名の「ほかN件」の前と同じで、
  // 番号の数が N+1 のときだけ置き換える。範囲上程の件名は rangeTitle に、件名を取った会議は titleFrom に残す。
  let rangeFixed = 0;
  const toHalfNum = (x) => x.replace(/[０-９]/g, (d) => "０１２３４５６７８９".indexOf(d));
  const RANGE = /^(.+)ほか([0-9０-９]+)件$/;
  for (const [mi, m] of meetings.entries()) {
    const groups = new Map();
    for (const a of (gian[m.id] || { agenda: [] }).agenda) if (RANGE.test(a.title)) (groups.get(a.title) || groups.set(a.title, []).get(a.title)).push(a);
    for (const [title, rows] of groups) {
      const [, base, n] = title.match(RANGE);
      if (rows.length !== +toHalfNum(n) + 1) continue;
      for (let k = mi + 1; k <= mi + 3 && k < meetings.length; k++) {
        const prev = (gian[meetings[k].id] || { agenda: [] }).agenda;
        const hits = rows.map((r) => prev.find((x) => x.no === r.no));
        if (!hits.some(Boolean)) continue;
        if (hits.every((h) => h && !RANGE.test(h.title)) && sqT(hits[0].title) === sqT(base)) {
          rows.forEach((r, i) => { r.rangeTitle = r.title; r.title = hits[i].title; r.kind = hits[i].kind; r.titleFrom = meetings[k].id; });
          rangeFixed += rows.length;
        }
        break;
      }
    }
  }

  // 挨拶の名指しの表の検査：索引に無い sid、ほかの区切りに入っている sid、決まりで拾われた sid があれば止める
  for (const r of aisatsuLedger) if (!aisatsuAdded.includes(r.sid) && !aisatsuErrors.some((e) => e.startsWith(r.sid + "："))) aisatsuErrors.push(`${r.sid}：発言の索引にありません`);
  if (aisatsuErrors.length) {
    console.error(`挨拶の名指しの表（data/aisatsu.tsv）の誤り ${aisatsuErrors.length} 件。データを書かずに止めます。`);
    for (const e of aisatsuErrors) console.error("  - " + e);
    process.exit(1);
  }

  mkdirSync(DATA, { recursive: true });
  const manifest = writeIndex(DATA, index);
  writeFileSync(join(DATA, "gian.json"), JSON.stringify(gian, null, 2));
  writeFileSync(join(DATA, "proceedings.json"), JSON.stringify(proceedings));

  // toc.json の indexed フラグを更新
  const tocPath = join(DATA, "toc.json");
  if (existsSync(tocPath)) {
    const toc = JSON.parse(readFileSync(tocPath, "utf8"));
    for (const t of toc) t.indexed = indexedIds.has(t.id);
    writeFileSync(tocPath, JSON.stringify(toc, null, 2));
  }

  const speakers = new Set(index.map((e) => e.name));
  console.log(`index: ${index.length} 発言 / ${indexedIds.size} 会議 / 発言者 ${speakers.size} 名（${manifest.shards.length} 年に分割）`);
  const segs = Object.values(proceedings).flatMap((p) => p.segments);
  const cnt = (k) => segs.filter((s) => s.kind === k).length;
  console.log(`proceedings.json: 挨拶 ${cnt("aisatsu")}（開会 ${segs.filter((s) => s.aisatsu === "kaikai").length}・閉会 ${segs.filter((s) => s.aisatsu === "heikai").length}・そのほか ${segs.filter((s) => s.aisatsu === "hoka").length}） / 一般質問 ${cnt("ippan")} / 議案質疑 ${cnt("shitsugi")} / 委員長報告 ${cnt("report")} / 討論 ${cnt("debate")} / 提案説明 ${cnt("proposal")} / 採決 ${cnt("vote")}`);
  console.log(`  一般質問の台帳：${ledgerSegs} 区切り・${ledgerQs} 問（台帳の無い区切り ${cnt("ippan") - ledgerSegs}）`);
  console.log(`  質疑の台帳：${shitsugiSegs} 区切り・${shitsugiRows} 行（台帳の無い区切り ${cnt("shitsugi") - shitsugiSegs}）`);
  console.log(`  挨拶の名指しの表：${aisatsuAdded.length} 区切り`);
  console.log(`  範囲上程の件名を前の会議の件名にした議案：${rangeFixed} 件`);
  console.log(`gian.json : 議案 ${Object.values(gian).reduce((s,g)=>s+g.agenda.length,0)} 件 / 一般質問者 ${Object.values(gian).reduce((s,g)=>s+g.ippan.length,0)} 名`);
}
run();
