// Japanese screen copy describes tasks. Species counts in the user's own album are independent of a list's size.
const files = /^app\/locales\/ja(?:-credits|-display)?\.js$/u;
export const JAPANESE_RULES = [
  {
    id: "ja-technical",
    what: "a technical name, version, size or download instruction",
    files,
    pattern:
      /モデル|ファイル|検出器?|検知器?|ディテクター?|ダウンロード|バージョン|メガバイト|ギガバイト|(?<!\{)\b(?:DEIM|COCO-?SSD|ONNX|TFLite|D-FINE|v[0-9]+|download|detector|files?|versions?|models?)\b|(?:\d|\{\w+\})?\s*(?:MB|GB)\b/iu,
  },
  {
    id: "ja-species-count",
    what: "a number of species in the bird list",
    files,
    pattern: /(?:[\d０-９.,，]+|[一二三四五六七八九十百千万数]+|\{\w+\})\s*(?:以上の|ほどの|近い|余りの)?\s*種(?:類)?/u,
    skipKeys: /^stats\.albumProgress$/u,
  },
];
