import { describe, expect, it } from "vitest";

import { bookCoverUrl } from "./book-cover";

describe("bookCoverUrl", () => {
  it("builds an Open Library cover URL from an ISBN with hyphens", () => {
    expect(bookCoverUrl("978-1-4920-5635-5")).toBe(
      "https://covers.openlibrary.org/b/isbn/9781492056355-L.jpg?default=false",
    );
  });

  it("returns null when there is no usable ISBN", () => {
    expect(bookCoverUrl(null)).toBeNull();
    expect(bookCoverUrl("")).toBeNull();
    expect(bookCoverUrl("123")).toBeNull();
  });
});
