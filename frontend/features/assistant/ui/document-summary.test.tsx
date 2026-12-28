import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DocumentSummary } from "./document-summary";

describe("DocumentSummary", () => {
  it("renders the reference and the cited passage", () => {
    const html = renderToStaticMarkup(
      createElement(DocumentSummary, { reference: "Fluent Python, p. 12", text: "Iterators are lazy." }),
    );
    expect(html).toContain('aria-label="Fluent Python, p. 12"');
    expect(html).toContain("Fluent Python, p. 12");
    expect(html).toContain("Iterators are lazy.");
  });

  it("omits the passage paragraph when there is no text", () => {
    const html = renderToStaticMarkup(createElement(DocumentSummary, { reference: "Notes", text: "" }));
    expect(html).toContain("Notes");
    expect(html).not.toContain("<p ");
  });
});
