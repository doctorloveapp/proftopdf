/** Leave room for the saved draft in a Vercel JSON request, including UTF-8. */
export function boundedLessonContext(text: string) {
  const value = text.slice(0, 120000),
    encoder = new TextEncoder();
  if (encoder.encode(value).length <= 200000) return value;
  const excerpts: string[] = [];
  for (let i = 0; i < 80; i++) {
    const start = Math.floor((i * (value.length - 720)) / 79);
    excerpts.push(
      value
        .slice(start, start + 720)
        .replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, ""),
    );
  }
  return (
    "[Contesto ridotto: estratti distribuiti]\n" + excerpts.join("\n[...]\n")
  );
}
