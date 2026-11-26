import ReactMarkdown from "react-markdown";
import { markdownBlocks } from "@/lib/notes/markdown";
const markdown = (text: string) => (
  <ReactMarkdown
    skipHtml
    components={{
      a: ({ children }) => <span>{children}</span>,
      img: () => null,
    }}
  >
    {text}
  </ReactMarkdown>
);
export default function LessonPreview({ text }: { text: string }) {
  let blocks;
  try {
    blocks = markdownBlocks(text, true);
  } catch {
    return (
      <>
        <p className="local-note">
          Una tabella modificata non ha colonne uniformi. Correggila prima di
          preparare il PDF.
        </p>
        <pre className="verbatim-preview">{text}</pre>
      </>
    );
  }
  return (
    <>
      {blocks.map((block, index) =>
        block.kind === "table" ? (
          <div className="lesson-table-scroll" key={index}>
            <table className="lesson-table">
              <thead>
                <tr>
                  {block.columns!.map((c, n) => (
                    <th key={n}>{markdown(c)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows!.map((row, n) => (
                  <tr key={n}>
                    {row.map((c, m) => (
                      <td key={m}>{markdown(c)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div key={index}>
            {markdown(
              block.kind === "heading"
                ? `${"#".repeat(block.level!)} ${block.text}`
                : block.kind === "bullet"
                  ? `${block.marker && /^\d/.test(block.marker) ? block.marker : "-"} ${block.text}`
                  : block.kind === "quote"
                    ? `> ${block.text}`
                    : block.text,
            )}
          </div>
        ),
      )}
    </>
  );
}
