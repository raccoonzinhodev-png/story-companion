import regular from "./fonts/serif-regular.ttf";
import italic from "./fonts/serif-italic.ttf";
import bold from "./fonts/serif-bold.ttf";
import boldItalic from "./fonts/serif-bolditalic.ttf";
import type { PrintFonts } from "./export";

/** The book font of the print PDF (a subset of Tinos, SIL Open Font License): shops want the fonts inside the file. */
export const PRINT_FONTS: PrintFonts = { r: regular, i: italic, b: bold, bi: boldItalic };
