import { describe, expect, it } from "vitest";
import { toCsv } from "./csv";
import { foldGenres, genreColor } from "./palette";

describe("csv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(toCsv([{ a: "x,y", b: 'say "hi"' }, { a: "line\nbreak", b: null }])).toBe('a,b\r\n"x,y","say ""hi"""\r\n"line\nbreak",');
  });
});
describe("palette", () => {
  it("keeps genre colours fixed and folds the rest", () => {
    expect(genreColor("Puzzle")).toBe("var(--s2)");
    expect(genreColor("Casino")).toBe("var(--s-other)");
    const f = foldGenres([{ genre: "Casino", value: 2 }, { genre: "Puzzle", value: 5 }, { genre: "Word", value: 1 }]);
    expect(f).toEqual([{ genre: "Puzzle", value: 5 }, { genre: "Other genres", value: 3, members: ["Casino", "Word"] }]);
  });
});
