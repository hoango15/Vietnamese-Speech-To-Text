export function ocrTranslationHint(language: string) {
  if (language !== "vi" && language !== "en") return "Nhận dạng văn bản từ ảnh và giữ nguyên ngôn ngữ gốc.";
  return `Dịch chữ trong ảnh sang ${language === "vi" ? "tiếng Việt" : "tiếng Anh"}. Bản dịch nằm dưới từng dòng gốc trong văn bản OCR và tệp TXT.`;
}
