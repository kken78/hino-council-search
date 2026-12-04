// 更新情報の行（updates.tsv。hino-portal DESIGN.md 2.6）を、取り込んだ新しい会議から作る。
// 会議の名前は meetings.json の name（画面の会議の名前と同じ字）。末尾の「会議録」は画面と同じに除く。
export const UPDATES_HEAD = "date\ttext\turl";

// before・after は meetings.json の配列。after にあって before に無い id の会議を、古い順に返す
export function newMeetings(before, after) {
  const old = new Set(before.map((m) => m.id));
  return after.filter((m) => !old.has(m.id)).sort((a, b) =>
    a.date && b.date && a.date !== b.date ? a.date.localeCompare(b.date) : a.id.localeCompare(b.id));
}

export function meetingLabel(m) {
  return String(m.name || "").replace(/会議録$/, "").trim();
}

// 行の文。会議の名前が空か、タブ・改行・「<」「>」を含むときは null（作らない）
export function updateText(meetings) {
  if (!meetings.length) return null;
  const labels = meetings.map(meetingLabel);
  if (labels.some((s) => !s || /[\x00-\x1f\x7f<>]/.test(s))) return null;
  return labels.join("と") + "の会議録を追加しました。";
}

// updates.tsv の字の見出し行のすぐ下に、date が空の行を足した字を返す。同じ text の行があれば null
export function addUpdateRow(tsv, text) {
  const lines = tsv.split("\n");
  if (lines[0].replace(/\r$/, "") !== UPDATES_HEAD) throw new Error(`updates.tsv の1行目が見出し行「${UPDATES_HEAD}」ではありません`);
  if (lines.slice(1).some((ln) => ln.replace(/\r$/, "").split("\t")[1] === text)) return null;
  lines.splice(1, 0, `\t${text}\t`);
  return lines.join("\n");
}
