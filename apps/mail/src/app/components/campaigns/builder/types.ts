import type { EditorVariable } from "@/app/components/campaigns/variable-picker";
import type { TestSetSaved } from "@/app/actions/campaign-test-sets";
import type { EmailDocument, Item, Words } from "@/lib/campaigns/document";
import type { Footer, Person } from "@/lib/campaigns/render";
import type { TestSet, TestValues } from "@/lib/campaigns/test-values";
import type { SaveResult } from "./autosave";
import type { DesignState, Device } from "./store";

/* What the builder is given: the design, who it goes to, and how to save, upload and send. */

export type Saver = (state: DesignState) => Promise<SaveResult>;
export type Uploader = (file: File) => Promise<{ ok: true; image: string } | { ok: false; error: string }>;
export type SavedBlock = { id: string; name: string; item: Item };

export type BuilderProps = {
  name: string;
  back: string;
  document: EmailDocument;
  words?: Record<string, Words>;
  /** The campaign's languages (codes), the default first or not; one or none hides the switch. */
  languages?: string[];
  defaultLanguage?: string;
  /** Whose details fill the variables in the canvas. */
  person: Person;
  /** People it goes to, to see it as each of them gets it ("Preview as"); the first is shown first. */
  people?: Person[];
  footer?: Footer;
  subject?: string;
  preview?: string;
  /** Where an uploaded image loads from. */
  imageUrl: (id: string) => string;
  /** The canvas's HTML before it's shown (stories swap the image addresses for drawings). */
  draw?: (html: string) => string;
  fields: EditorVariable[];
  save: Saver;
  upload: Uploader;
  /** Rows and blocks people saved, to drop in; with the three below, Saved shows in the Blocks panel and blocks can be saved. */
  savedBlocks?: SavedBlock[];
  saveBlock?: (item: Item, name: string) => Promise<{ ok: true; block: SavedBlock } | { ok: false; error: string }>;
  /** A saved block for this email: its images copied, new ids. */
  placeBlock?: (id: string) => Promise<{ ok: true; item: Item } | { ok: false; error: string }>;
  deleteBlock?: (id: string) => Promise<{ ok: boolean }>;
  /** A video link's picture (YouTube, Vimeo), kept by the app: an uploaded image's id. Without it, pictures are uploaded by hand. */
  thumbnail?: (url: string) => Promise<{ ok: true; image: string } | { ok: false; error: string }>;
  /** Each language's footer, as its readers get it (else `footer`). */
  footers?: Record<string, Footer>;
  /**
   * Send a test: `saveNow` saves what's on screen first and says whether it worked; `test`, the test values in use (a
   * kept set by id when unchanged, else the values) and the name to show. Hidden without it.
   */
  onTestSend?: (saveNow: () => Promise<boolean>, test?: TestChoice) => void;
  /** The campaign's kept test value sets (PRD 37); with the two below, sets can be kept, changed and deleted. */
  testSets?: TestSet[];
  saveTestSet?: (input: { id?: string; name: string; values: TestValues }) => Promise<TestSetSaved>;
  deleteTestSet?: (id: string) => Promise<{ ok: boolean }>;
  initialDevice?: Device;
  initialSelected?: string | null;
};

/** What Send a test uses when test values are on. */
export type TestChoice = { set?: string; values?: TestValues; name: string };
