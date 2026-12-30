/** Words: spelling, plurals, synonyms, numbers such as "2 lakh", and common Hinglish. */

export const SYNONYMS: string[][] = [
  ["quantity", "qty", "unit", "volume", "piece"],
  ["customer", "client", "buyer", "party", "consumer", "shopper"],
  ["product", "item", "sku", "good", "article", "model"],
  ["region", "area", "zone", "territory"],
  ["city", "town", "location", "place"],
  ["store", "branch", "outlet", "shop"],
  ["category", "type", "segment", "class", "group"],
  ["salesperson", "rep", "agent", "seller", "executive", "salesman"],
  ["employee", "staff", "worker", "member"],
  ["order", "invoice", "transaction", "bill", "deal", "purchase", "booking"],
  ["price", "rate"],
  ["rating", "rated", "star"],
  ["salary", "pay", "paid", "wage", "ctc", "compensation"],
  ["score", "mark", "grade", "point"],
  ["department", "dept", "team", "division"],
  ["channel", "medium", "source", "platform"],
  ["payment", "mode"],
  ["vendor", "supplier"],
  ["country", "nation", "market"],
  ["discount", "offer", "rebate"],
  ["expense", "cost", "spend", "expenditure", "spending"],
  ["revenue", "sale", "turnover", "income"],
  ["profit", "earning"],
  ["plan", "tier", "package", "subscription"],
  ["status", "state", "stage"],
  ["person", "name", "who"],
];

const HINGLISH: Array<[RegExp, string]> = [
  [/\b(\w+) ke? (hisab|hisaab|anusar) se\b/g, "by $1"],
  [/\bsabse (zyada|jyada|jada|bada|badi|accha|acchi|achha)\b/g, "highest"],
  [/\bsabse (kam|chhota|chota|kharab|bura)\b/g, "lowest"],
  [/\bkitn[aei] (order|customer|product|log|bill|client|item)s?\b/g, "how many $1"],
  [/\bkitn[aei]\b/g, "how much"],
  [/\b(dikhao|dikha do|batao|bata do|bataiye|dikhaiye)\b/g, "show"],
  [/\b(kyun|kyu|kyon|kyo)\b/g, "why"],
  [/\bkaun ?s[aei]\b|\bkons[aei]\b|\bkis\b/g, "which"],
  [/\b(mahin[ae]|mahino)\b/g, "month"],
  [/\b(saal|sal|varsh)\b/g, "year"],
  [/\bhar\b/g, "each"],
  [/\b(pichl[aei]|pichhl[aei]|pehl[ae] wala)\b/g, "last"],
  [/\b(bikri|bikri|becha|bika|biki)\b/g, "sales"],
  [/\b(munafa|munafe|fayda|faida)\b/g, "profit"],
  [/\b(kharch[aei]?|lagat)\b/g, "expenses"],
  [/\b(kamai|aay)\b/g, "revenue"],
  [/\b(gir[aei]|ghat[aei]|kam hu[aei]|kam ho gay[aei])\b/g, "fell"],
  [/\b(badh[aei]|badh gay[aei])\b/g, "increased"],
  [/\b(se zyada|se jyada|se upar)\b/g, "above"],
  [/\bse (kam|niche|neeche)\b/g, "below"],
  [/\b(ausat|ausatan)\b/g, "average"],
  [/\bkul\b/g, "total"],
  [/\baur\b/g, "and"],
  [/\b(grahak)\b/g, "customer"],
  [/\b(ka|ki|ke|ko|mein|mai|hai|hain|tha|thi|the|hua|hui|hue|raha|rahi|wal[aei]|ne|bhi|kya|mera|meri|mere|hamara|hamari|rupay[ae]|rupee)\b/g, " "],
];

/** Only sentences with clear Hindi words are translated, so English questions stay as they are. */
const IS_HINGLISH = /\b(kitn[aei]|sabse|dikhao|batao|bata|kyun?|kyon|kaun|kons[aei]|mahin[ae]|saal|pichl[aei]|bikri|munafa|kharch[aei]?|hu[aei]|hai|hain|tha|thi|mein|zyada|jyada|kul|ausat|gir[aei]|badh[aei]|har)\b/;

export function stem(word: string): string {
  if (word.length < 4 || /(ss|us|is)$/.test(word)) return word;
  if (/ies$/.test(word)) return word.length > 4 ? `${word.slice(0, -3)}y` : word.slice(0, -1);
  if (/(sh|ch|x|ss|zz)es$/.test(word)) return word.slice(0, -2);
  return word.replace(/s$/, "");
}

export const stems = (text: string) =>
  text.toLowerCase().replace(/([a-z])['’]s\b/g, "$1").replace(/[^a-z0-9%.\p{Script=Devanagari}]+/gu, " ").trim().split(" ").filter(Boolean).map(stem);

const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, lakh: 1e5, lac: 1e5, l: 1e5, crore: 1e7, cr: 1e7, million: 1e6, mn: 1e6, m: 1e6, billion: 1e9, bn: 1e9 };

/** Lower case, plain numbers, no punctuation, singular words. */
export function normalize(input: string): string {
  let q = ` ${input.toLowerCase()} `
    .replace(/([a-z])['’]s\b/g, "$1")
    .replace(/[₹$€£]|\b(rs\.?|inr|usd)(?=\s*\d)/g, " ")
    .replace(/(\d),(?=\d{2,3}\b)/g, "$1")
    .replace(/(\d),(?=\d)/g, "$1")
    .replace(/(\d+(?:\.\d+)?)\s*(thousand|lakhs?|lacs?|crores?|cr|million|mn|billion|bn|k|l|m)\b/g, (_, n: string, unit: string) =>
      String(Math.round(Number(n) * SCALE[unit.replace(/s$/, "")])))
    .replace(/>=/g, " at least ").replace(/<=/g, " at most ").replace(/>/g, " above ").replace(/</g, " below ")
    .replace(/(\d{4}-\d{2}-\d{2})/g, (d) => d.replace(/-/g, "~"))
    .replace(/[-–—]/g, (dash, at: number, all: string) => (/\d/.test(all[at - 1] ?? "") && /\d/.test(all[at + 1] ?? "") ? "-" : " "))
    .replace(/&/g, " and ").replace(/\bprofitable\b/g, "profit").replace(/\bin loss\b|\blosing money\b/g, "profit")
    .replace(/[^a-z0-9%.~\-/\p{Script=Devanagari} ]+/gu, " ")
    .replace(/\.(?!\d)/g, " ");
  q = q.replace(/\b(two|three|four|five|six|seven|eight|nine|ten|twelve|twenty)\b/g, (w) => String({ two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20 }[w]));
  if (IS_HINGLISH.test(q)) for (const [pattern, word] of HINGLISH) q = q.replace(pattern, word);
  return ` ${q.trim().split(/\s+/).map(stem).join(" ")} `;
}

/** Letters changed, added, missing or swapped between two words. */
export function distance(a: string, b: string, limit = 2): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const row: number[][] = [Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    row[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      row[i][j] = Math.min(row[i - 1][j] + 1, row[i][j - 1] + 1, row[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[i][j] = Math.min(row[i][j], row[i - 2][j - 2] + 1);
    }
  }
  return row[a.length][b.length];
}

/** Words that shape a question. They are never "unknown" and never spelling mistakes. */
export const GRAMMAR = new Set(stems(`
a an the of for in on at to from by per with without and or not no is are was were be been do does did done has have had will would can could should may might
i me my we our you your it its this that these those they them their there here what which who whom whose when where why how much many
show give tell list display find get see want need know let make made please look help draw plot chart graph table report view compute calculate
all any each every some both only just also than then as so if but about across among over under between within during through into out up down
total sum overall combined altogether average avg mean median typical highest lowest maximum minimum max min most least best worst top bottom largest smallest biggest greatest fewest second third fourth fifth
high low higher lower more less greater fewer above below exceed exceeding least equal same different distinct unique new old other others rest else instead except excluding exclude ignore ignoring remove without besides
number count amount value figure data row record entry line result answer detail information info percentage percent share proportion contribution contribute ratio split breakdown break wise
trend time change changed growth grow grew grown growing increase increased increasing decrease decreased decreasing rise rose risen fall fell fallen falling drop dropped decline declined declining improve improved progress progression history
compare comparison compared comparing versus vs difference differ gap against
year month week day quarter date period daily weekly monthly quarterly yearly annual annually weekday weekend half first last latest recent previous past current next today yesterday since before after until till ago
forecast predict prediction project projected projection estimate expect expected future likely
reason cause caused driver drive driven driving explain happen happened behind responsible
correlation correlate correlated relationship relation related affect affecting affected impact influence influencing depend effect cheap priciest
outlier anomaly anomalies unusual abnormal strange suspicious spike weird odd distribution histogram spread range
overview summary summarize summarise insight highlight key finding takeaway interesting important main analyse analyze analysis
missing null blank empty duplicate quality clean error column field structure schema ask able
cumulative running rolling cagr compound pareto account
sold sell selling bought buy earned earn spent generate generated bring brought come came perform performing performance popular doing well business company firm
january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec
sunday monday tuesday wednesday thursday friday saturday
order sale revenue profit loss margin customer product region
cheapest costliest expensive slow slowest fast faster fastest busiest quietest weakest strongest weak strong minus like size bill ticket basket leverage hello hi hey thanks thank ok okay yes
`.trim()));

/** Words worth correcting a typing mistake into. */
export const IMPORTANT = stems(`total average highest lowest maximum minimum trend growth compare comparison forecast predict month monthly quarter quarterly yearly weekly daily
revenue sales profit expenses margin customer product region category quantity percentage share between previous correlation outlier overview summary distribution median cumulative
january february march april june july august september october november december which highest`);
