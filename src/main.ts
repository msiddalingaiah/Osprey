// Osprey application shell: opening, importing and saving, panels, canvas interaction, commands.

import { Editor, subject, type CornerDrag, type LineEndDrag, type MoveSession, type PlaceSession, type PourSession, type RouteSession, type ViaSession, type WireSession } from './app/editor';
import { edgeMiddle } from './edit/pours';
import { layerNumber } from './model/layers';
import { canPickFiles, chooseFiles, OPEN_EXTENSIONS, pickFile, type OpenedFile, pickFiles, saveFile, saveToFolder, type FileHandle, type FolderHandle, type OpenKind } from './app/files';
import { Commands, type Command } from './app/commands';
import { MenuBar } from './app/menus';
import { openPalette, showDialog, showShortcuts } from './app/palette';
import { browserUserDir, idbGet, idbSet, type Sub } from './app/userdir';
import { dirName, isNative, nativeDir, nativeFile, nativeUserDir, pathOf, startupFile } from './app/native';
import { Selection, type SelectMode } from './app/selection';
import { parseEagle } from './eagle/parse';
import { parseClip, type Clip, type Pasted } from './edit/clipboard';
import type { Layer } from './eagle/types';
import type { Point } from './geom/transform';
import { componentName, ProjectIndex, sameNetName } from './model/derive';
import { drc, type DrcResult, type Violation } from './model/drc';
import { erc, ercKey, type ErcProblem, type ErcResult } from './model/erc';
import { readLibrary, readProject, writeLibrary, writeProject } from './model/file';
import { freezePours, pourIsolate } from './model/pour';
import { designRules, parseDru } from './model/rules';
import { exportEagle, exportEagleLibrary } from './model/export-eagle';
import { DEFAULT_JOB, parseCamJob, runCam, type CamJob } from './cam/job';
import { assemblyFiles, doNotPlace } from './cam/assembly';
import { zip } from './cam/zip';
import { importEagle, importLibrary, importLibraryFile } from './model/import-eagle';
import type * as O from './model/types';
import { buildBoardScene } from './scene/board';
import { airwireNets, hideAirwires, type AirwireNet } from './scene/airwires';
import { supplyReason, viaAlone } from './edit/properties';
import { MIN_PRACTICAL_WIDTH, milToMm, parseWidth, TRACE_WIDTHS_MIL, traceWidth, widthLabel } from './edit/route';
import { boardArea, isGroundNet } from './model/placement';
import { DEFAULT_PLACE_PREFS, type PlacePrefs } from './edit/autoplace';
import { PlaceJob, type PlaceProgress } from './app/place-jobs';
import { indexScene, type SceneIndex } from './scene/index';
import { buildLibraryScene, libraryItemProps, type LibraryItemKind, type LibraryItemRef } from './scene/library';
import { libraryProject } from './edit/library';
import { FORMAT_VERSION } from './model/types';
import { buildSchematicScene } from './scene/schematic';
import { fmtIn, fmtXY, parsePt } from './scene/text';
import { describePassive, lcscStatus, readLcscTable, setLcscParts, type LcscPart, type LcscStatus } from './model/lcsc';
import { blockColors, blockShapes, type BlockShape } from './scene/blocks';
import { blockOf, blockPaths, inBlock, normalizeBlockPath } from './model/blocks';
import type { Bounds, Owner, Scene, Target } from './scene/types';
import { pick, pickBox } from './view/hittest';
import { displayLayers, layerColor, layerName } from './view/palette';
import { render } from './view/render';
import { Viewport } from './view/viewport';

type ViewKind = 'schematic' | 'board' | 'library';

interface SourceFile {
  name: string;
  text: string;
  handle?: FileHandle;
}

// ---------------------------------------------------------------------------
// DOM

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('canvas');
const stage = $<HTMLDivElement>('stage');
const ctx = canvas.getContext('2d')!;
const fileInput = $<HTMLInputElement>('file-input');
const sheetField = $<HTMLLabelElement>('sheet-field');
const sheetSelect = $<HTMLSelectElement>('sheet-select');
const docTitle = $<HTMLSpanElement>('doc-title');
const layerList = $<HTMLUListElement>('layer-list');
const libraryPanel = $<HTMLElement>('library-panel');
const libraryFilter = $<HTMLInputElement>('library-filter');
const libraryList = $<HTMLDivElement>('library-list');
const libraryTabs = $<HTMLDivElement>('library-tabs');
const copyPanel = $<HTMLElement>('copy-panel');
const copyRoute = $<HTMLDivElement>('copy-route');
const copyTabs = $<HTMLDivElement>('copy-tabs');
const copyFilter = $<HTMLInputElement>('copy-filter');
const copyList = $<HTMLDivElement>('copy-list');
const copyBtn = $<HTMLButtonElement>('copy-btn');
const inspector = $<HTMLDivElement>('inspector');
const errorBox = $<HTMLDivElement>('error');
const dropOverlay = $<HTMLDivElement>('drop-overlay');
const statusPos = $<HTMLSpanElement>('status-pos');
const statusZoom = $<HTMLSpanElement>('status-zoom');
const statusSel = $<HTMLSpanElement>('status-sel');
const statusMsg = $<HTMLSpanElement>('status-msg');
const statusHint = $<HTMLSpanElement>('status-hint');
const undoBtn = $<HTMLButtonElement>('undo-btn');
const redoBtn = $<HTMLButtonElement>('redo-btn');
const saveBtn = $<HTMLButtonElement>('save-btn');
const camInput = $<HTMLInputElement>('cam-input');
const viewToggle = $<HTMLDivElement>('view-toggle');
const projectPanel = $<HTMLElement>('project-panel');
const partsPanel = $<HTMLElement>('parts-panel');
const partsSource = $<HTMLSelectElement>('parts-source');
const partsFilter = $<HTMLInputElement>('parts-filter');
const partsList = $<HTMLDivElement>('parts-list');
const partsChoice = $<HTMLDivElement>('parts-choice');
const lbrInput = $<HTMLInputElement>('lbr-input');
const wireBtn = $<HTMLButtonElement>('wire-btn');
const pourBtn = $<HTMLButtonElement>('pour-btn');
const viaBtn = $<HTMLButtonElement>('via-btn');
const textBtn = $<HTMLButtonElement>('text-btn');
const layerField = $<HTMLLabelElement>('layer-field');
const layerSelect = $<HTMLSelectElement>('layer-select');
const widthField = $<HTMLLabelElement>('width-field');
const widthSlot = $<HTMLSpanElement>('width-slot');
const drcPanel = $<HTMLElement>('drc-panel');
const drcName = $<HTMLSpanElement>('drc-name');
const drcLoad = $<HTMLSelectElement>('drc-load');
const drcSummary = $<HTMLDivElement>('drc-summary');
const drcList = $<HTMLDivElement>('drc-list');
const druInput = $<HTMLInputElement>('dru-input');
const drawTools = $<HTMLSpanElement>('draw-tools');
const ercPanel = $<HTMLElement>('erc-panel');
const blocksPanel = $<HTMLElement>('blocks-panel');
const blocksList = $<HTMLElement>('blocks-list');
const ercSummary = $<HTMLDivElement>('erc-summary');
const ercList = $<HTMLDivElement>('erc-list');

// ---------------------------------------------------------------------------
// State

const vp = new Viewport();
const selection = new Selection();
/** The open project (schematic and/or board), or a library being viewed. */
let project: O.Project | undefined;
let library: { name: string; lib: O.Library; file: O.LibraryFile } | undefined;
/** File name the project saves to, and where (when opened through the native dialog). */
let saveName = '';
let saveHandle: FileHandle | undefined;
/** What the Eagle import reported (inconsistencies, conflicting library copies…). */
let importReport: string[] = [];
let view: ViewKind = 'schematic';
let editor: Editor | undefined;

/** What each view remembers while another is shown. */
interface ViewState {
  cx: number;
  cy: number;
  zoom: number;
  visibility: Map<number, boolean>;
  selection: string[];
}
const viewStates = new Map<ViewKind, ViewState>();
let index: SceneIndex | undefined;
const layers: Layer[] = displayLayers();
const layerMap = new Map<number, Layer>(layers.map((l) => [l.number, l]));
let visibility = new Map<number, boolean>();
let hover: string | undefined;
let libraryItem: LibraryItemRef | undefined;
/** Copying into the open library: where from, which of its items were copied, and what they added here. */
let copySource: { name: string; lib: O.Library; copied: Set<string>; added: Set<string> } | undefined;
/** The source item shown (read only) while copying. */
let copyPreview: LibraryItemRef | undefined;
/** Which kind of item the Copy panel lists. */
let copyTab: LibraryItemKind = 'component';
/** Which kind of item the library list shows. */
let libraryTab: LibraryItemKind = 'component';
/** The library item shown, as an object: its id changes when it (or the library) is renamed. */
let libraryObject: { id: string } | undefined;
/** The component variant whose connections are shown and edited (an object: it may be renamed). */
let libraryVariant: O.Variant | undefined;
let box: { start: Point; end: Point } | undefined;
/** World position of the cursor (last known). */
let cursor: Point = { x: 0, y: 0 };

/** Adding parts: the session places gates under the cursor until stopped. */
let placing: PlaceSession | undefined;
/** Libraries loaded for adding parts (Eagle .lbr files), by file name. */
const loadedLibraries = new Map<string, O.Library>();
/** The user directory: libraries/, rules/, cam/ and parts/ (src/app/userdir.ts). */
// (In the native app a folder on disk, through its own commands: no permission asked on each start.)
const userDir = isNative() ? nativeUserDir() : browserUserDir();
/** The component chosen in the Add part panel. */
let chosen: { source: string; id: string } | undefined;

/**
 * The last design-rule check (kept up to date after edits once run), and the problems chosen in
 * the list to be marked on the board (by message, so they stay chosen as the check reruns).
 */
let drcResult: DrcResult | undefined;
const drcShown = new Set<string>();
/** The last electrical rule check of the schematic, kept up to date once run; problems marked on the sheet. */
let ercResult: ErcResult | undefined;
const ercShown = new Set<string>();

/** Show poured copper, or only pour outlines. */
let showPours = storeGet('osprey.showPours') !== 'no';
/** Show block outlines (Shift+B), and the outlines of the current view. */
let showBlocks = storeGet('osprey.showBlocks') !== 'no';
let blocks: BlockShape[] = [];

/** Nets whose airwires are hidden (a view choice, per open project), and whether that list is open. */
const hiddenAirwires = new Set<string>();
let airwireNetsOpen = false;

/** Drawing wires (the W key): active until stopped. */
let wiring: WireSession | undefined;
/** Routing traces (the W key on the board): active until stopped. */
let routing: RouteSession | undefined;
/** Drawing a pour (the Pour button): ends when the pour is closed or cancelled. */
let pouring: PourSession | undefined;
/** Placing vias (the Via button): active until stopped. */
let vias: ViaSession | undefined;
/** A pour corner being dragged (from its handle), and the corner last clicked (Del removes it). */
let cornerDrag: CornerDrag | undefined;
let activeCorner: { pour: O.PolygonShape; index: number } | undefined;
/** A drawing line end being dragged (from its handle), e.g. a board outline corner. */
let lineDrag: LineEndDrag | undefined;
/** The net of the last pour drawn (the default for the next one). */
let lastPour: { net?: string } = {};
/** The copper layer Route and Pour work on (the toolbar's Layer selector; remembered while the project is open). */
let activeLayer: string | undefined;

/** An interactive move: started by dragging a selected object (`drag`) or by the M key. */
let move: { session: MoveSession; start: Point; drag: boolean; paste?: Pasted } | undefined;
/** The last clip copied here (used when the system clipboard can't be read). */
let lastClip: Clip | undefined;

const isVisible = (layer: number) => visibility.get(layer) ?? true;

function views(): ViewKind[] {
  if (library) return ['library'];
  const out: ViewKind[] = [];
  if (project?.schematic) out.push('schematic');
  if (project?.board) out.push('board');
  return out;
}

/** Whether the view can be edited: a project, or a library's symbol or footprint (components not yet). */
const editable = () => !!editor && (view !== 'library' || (!!libraryItem && !copyPreview));

// ---------------------------------------------------------------------------
// Opening, importing and saving

const samples = {
  ...import.meta.glob('../samples/osprey/*.{osprey,ospreylib}', { query: '?raw', import: 'default' }),
  ...import.meta.glob('../samples/eagle/*.{sch,brd,lbr}', { query: '?raw', import: 'default' }),
};

interface Sample {
  paths: string[];
}

/**
 * Samples, opened by link (#key): Osprey projects ("TA7358A.osprey"), Eagle pairs to import
 * ("TA7358A.sch+brd"), Osprey libraries and Eagle libraries ("madhu.lbr").
 */
function sampleList(): Map<string, Sample> {
  const paths = Object.keys(samples).sort();
  const file = (p: string) => p.split('/').pop()!;
  const out = new Map<string, Sample>();
  for (const p of paths.filter((x) => x.endsWith('.osprey'))) out.set(file(p), { paths: [p] });
  const pairs = new Map<string, string[]>();
  for (const p of paths.filter((x) => /\.(sch|brd)$/.test(x))) {
    const base = file(p).replace(/\.(sch|brd)$/, '');
    pairs.set(base, [...(pairs.get(base) ?? []), p]);
  }
  for (const [base, ps] of pairs) {
    const exts = ps.map((p) => p.slice(p.lastIndexOf('.') + 1)).sort().reverse(); // sch before brd
    out.set(`${base}.${exts.join('+')}`, { paths: ps });
  }
  for (const p of paths.filter((x) => x.endsWith('.ospreylib'))) out.set(file(p), { paths: [p] });
  for (const p of paths.filter((x) => x.endsWith('.lbr'))) out.set(file(p), { paths: [p] });
  return out;
}

/** "#<sample>" or "#<sample>/board"; older links "#TA7358A" and "#TA7358A.brd" still work. */
function parseSampleLink(hash: string, list: Map<string, Sample>): { key?: string; view?: ViewKind } {
  const [raw, viewPart] = decodeURIComponent(hash.replace(/^#/, '')).split('/');
  let key = raw ?? '';
  let view: ViewKind | undefined = viewPart === 'board' ? 'board' : viewPart === 'schematic' ? 'schematic' : undefined;
  if (!list.has(key)) {
    const base = key.replace(/\.(sch|brd)$/, '');
    if (key.endsWith('.brd')) view = 'board';
    key = list.has(`${base}.osprey`) ? `${base}.osprey` : [...list.keys()].find((k) => k.startsWith(`${base}.`)) ?? '';
  }
  return { ...(key ? { key } : {}), ...(view ? { view } : {}) };
}

/** The sample currently open (its key), to keep the address bar pointing at it. */
let openSample = '';

/** Open a sample by its key ("TA7358A.osprey", "TA7358A.sch+brd"), pointing the address bar at it. */
async function openSampleKey(key: string, initialView?: ViewKind): Promise<void> {
  const sample = sampleList().get(key);
  if (!sample) return;
  const sources = await Promise.all(
    sample.paths.map(async (p): Promise<SourceFile> => ({ name: p.split('/').pop()!, text: (await samples[p]!()) as string })),
  );
  openSample = key;
  openSources(sources, initialView);
  storeSet('osprey.sample', key);
  updateSampleLink();
}

function initSamples(): void {
  const list = sampleList();
  const link = parseSampleLink(location.hash, list);
  const remembered = storeGet('osprey.sample');
  const initial = link.key ?? (remembered && list.has(remembered) ? remembered : [...list.keys()][0]);
  if (initial) {
    void openSampleKey(initial, link.key ? link.view : undefined);
  }
}

/** A file of your own is open: the address bar no longer points at a sample. */
function clearSampleLink(): void {
  openSample = '';
  history.replaceState(null, '', location.pathname + location.search);
}

/** Point the address bar at the open sample and view, so a reload comes back to it. */
function updateSampleLink(): void {
  if (!openSample) return;
  history.replaceState(null, '', `#${encodeURIComponent(openSample)}${view === 'board' ? '/board' : ''}`);
}

/**
 * Open files: an Osprey project (.osprey), an Eagle schematic and/or board (imported into a
 * new project), or an Eagle library (viewed).
 */
function openSources(sources: SourceFile[], initialView?: ViewKind): void {
  const ext = (s: SourceFile) => s.name.slice(s.name.lastIndexOf('.')).toLowerCase();
  try {
    const kinds = new Set(sources.map(ext));
    let next: { project?: O.Project; library?: { name: string; lib: O.Library; file: O.LibraryFile }; report: string[]; name: string; handle?: FileHandle };
    if (kinds.has('.osprey')) {
      if (sources.length > 1) throw new Error('Open one Osprey project at a time');
      const src = sources[0]!;
      next = { project: readProject(src.text), report: [], name: src.name, ...(src.handle ? { handle: src.handle } : {}) };
    } else if (kinds.has('.lbr') || kinds.has('.ospreylib')) {
      if (sources.length > 1) throw new Error('Open a library on its own');
      const src = sources[0]!;
      // An Eagle library is imported; saving writes it as an Osprey library.
      const eagle = ext(src) === '.lbr';
      const file = eagle ? importLibraryFile(src.name, parseEagle(src.text)) : readLibrary(src.text);
      next = {
        library: { name: file.name, lib: file.library, file }, report: [],
        name: eagle ? `${file.name}.ospreylib` : src.name,
        ...(!eagle && src.handle ? { handle: src.handle } : {}),
      };
    } else {
      const eagle = sources.filter((s) => ['.sch', '.brd'].includes(ext(s)));
      if (!eagle.length) throw new Error('Choose an .osprey project or .ospreylib library, Eagle .sch/.brd files to import, or an Eagle .lbr library');
      const { project: p, report } = importEagle(eagle.map((s) => ({ name: s.name, file: parseEagle(s.text) })));
      const missing = !p.schematic ? '.sch' : !p.board ? '.brd' : undefined;
      if (missing) report.unshift(`Only one file was imported; select the ${missing} too to import the whole project.`);
      next = { project: p, report, name: `${p.project.name}.osprey` };
    }
    cancelMove();
    stopPlacing();
    stopWiring();
    stopRouting();
    stopPouring();
    stopVias();
    lastPour = {};
    activeLayer = undefined;
    routeWidth = undefined;
    drcResult = undefined;
    drcShown.clear();
    ercResult = undefined;
    ercShown.clear();
    project = next.project;
    library = next.library;
    importReport = next.report;
    saveName = next.name;
    saveHandle = next.handle;
    outputFolder = undefined;
    syncProjectName();
    editor = project ? new Editor(project, onEdited) : library ? new Editor(libraryProject(library.file), onEdited) : undefined;
    viewStates.clear();
    libraryItem = undefined;
    hiddenAirwires.clear();
    hideError();
    if (library) {
      copySource = undefined;
      copyPreview = undefined;
      setupLibrary();
    }
    const vs = views();
    showView(initialView && vs.includes(initialView) ? initialView : vs[0]!, false);
    if (project) void updateOnOpen(editor!);
    if (importReport.length) flash(`Imported with ${importReport.length} note(s); see the Project panel`);
    else if (library && sources[0] && ext(sources[0]) === '.lbr') flash(`Imported ${sources[0].name}; Save writes it as ${saveName}`);
  } catch (e) {
    const what = sources.map((x) => x.name).join(' + ');
    showError(`Could not open ${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** File ▸ Open project, Open library, Import Eagle: the open dialog, showing only that kind of file. */
const fileError = (e: unknown) => showError(`Could not open file: ${e instanceof Error ? e.message : String(e)}`);

async function openViaDialog(kind: OpenKind, ask = true): Promise<void> {
  if (ask && !confirmDiscard()) return;
  if (!canPickFiles()) {
    fileInput.accept = OPEN_EXTENSIONS[kind].join(',');
    fileInput.multiple = kind === 'eagle';
    fileInput.click();
    return;
  }
  try {
    const files = await pickFiles(kind);
    if (!files.length) return;
    openSources(files);
    clearSampleLink();
    if (files.length === 1) addRecent(files[0]!.name, files[0]!.handle);
  } catch (e) {
    showError(`Could not open file: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function openDropped(files: File[]): Promise<void> {
  if (!files.length || !confirmDiscard()) return;
  openSources(await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))));
  clearSampleLink();
}

/** File ▸ New project: an empty schematic (one sheet) and board (a 50 × 40 mm outline). */
function newProject(): void {
  if (!confirmDiscard()) return;
  const [w, h] = [50, 40];
  const corners: [number, number][] = [[0, 0], [w, 0], [w, h], [0, h]];
  const p: O.Project = {
    osprey: FORMAT_VERSION, project: { name: 'untitled' },
    library: { symbols: [], footprints: [], components: [] }, parts: [], nets: [],
    schematic: { grid: { step: 2.54, fine: 0.254, unit: 'inch' }, sheets: [{ id: '1', gates: [], drawing: [] }] },
    board: {
      grid: { step: 0.635, fine: 0.127, unit: 'mm' }, layers: ['copper.top', 'copper.bottom'], footprints: [],
      drawing: corners.map((a, i) => ({ line: [a, corners[(i + 1) % 4]!], width: 0, layer: 'outline' })),
    },
  };
  openSources([{ name: 'untitled.osprey', text: JSON.stringify(p) }]);
  clearSampleLink();
  flash('New project: add parts with A, draw wires with W; Save asks where to keep it');
}

/** File ▸ New library: an empty library to draw symbols and footprints in. */
function newLibrary(name = 'untitled', ask = true): void {
  if (ask && !confirmDiscard()) return;
  const file: O.LibraryFile = { osprey: FORMAT_VERSION, name, library: { symbols: [], footprints: [], components: [] } };
  openSources([{ name: `${name}.ospreylib`, text: writeLibrary(file) }]);
  clearSampleLink();
  flash('New library: add a symbol or footprint (Library panel), and name the library in the inspector');
}

/**
 * Make the project's name its file's name (without .osprey), so the title, CAM and assembly
 * zips and Eagle export follow the file: on opening, and on saving under a new name. Returns
 * whether the name changed.
 */
function syncProjectName(): boolean {
  if (!project || !saveName.toLowerCase().endsWith('.osprey')) return false;
  const stem = saveName.slice(0, -'.osprey'.length);
  if (!stem || project.project.name === stem) return false;
  project.project.name = stem;
  return true;
}

/** Save the project as one `.osprey` file, or the library as an `.ospreylib` file; `as`: ask where (Save as). */
async function save(as = false): Promise<void> {
  if (library) return saveLibrary(library.file, as);
  if (!editor || !project) return;
  if (move) commitMove();
  try {
    const result = await saveFile(editor.serialize(), saveName, as ? undefined : saveHandle, 'osprey', saveHandle);
    if (!result) return; // cancelled
    if (result.handle) {
      saveHandle = result.handle;
      saveName = result.handle.name;
      // Saved under a new name: the project takes it, and the file is written again with it.
      if (syncProjectName()) await saveFile(editor.serialize(), saveName, saveHandle);
      addRecent(saveName, saveHandle);
    }
    editor.history.markSaved();
    flash(`${result.method === 'written' ? 'Saved' : 'Downloaded'} ${saveName}`);
    updateChrome();
  } catch (e) {
    showError(`Could not save ${saveName}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Save the library: to its file; a new or imported one (no file yet) goes into the user
 * directory's libraries/ when there is one (asking before replacing a file there), else
 * wherever the save dialog says.
 */
async function saveLibrary(file: O.LibraryFile, as = false): Promise<void> {
  try {
    if (move) commitMove();
    const text = writeLibrary(file);
    if (!saveHandle && !as && userDir.status === 'ready'
      && (!userDir.has('libraries', saveName) || window.confirm(`Replace ${saveName} in the user directory?`))) {
      saveHandle = await userDir.write('libraries', saveName, text);
      editor?.history.markSaved();
      flash(`Saved ${saveName} in the user directory (${userDir.label}): Add part lists it`);
      updateChrome();
      return;
    }
    const result = await saveFile(text, saveName, as ? undefined : saveHandle, 'ospreylib', saveHandle);
    if (!result) return; // cancelled
    if (result.handle) {
      saveHandle = result.handle;
      saveName = result.handle.name;
      addRecent(saveName, saveHandle);
    }
    // It may be a library in the user directory: Add part and updates read it again.
    if (userDir.status === 'ready') await userDir.refresh();
    editor?.history.markSaved();
    flash(`${result.method === 'written' ? 'Saved' : 'Downloaded'} ${saveName}`);
    updateChrome();
  } catch (e) {
    showError(`Could not save ${saveName}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Export the project as an Eagle schematic and board (one save dialog or download each), or the library as an Eagle library. */
async function exportToEagle(): Promise<void> {
  if (library) {
    const name = `${library.file.name}.lbr`;
    try {
      const result = await saveFile(exportEagleLibrary(library.file), name, undefined, 'eagle', saveHandle);
      if (result) flash(`Exported ${result.handle?.name ?? name}`);
    } catch (e) {
      showError(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    }
    return;
  }
  if (!project) return;
  if (move) commitMove();
  try {
    const { files } = exportEagle(project);
    const done: string[] = [];
    for (const [name, text] of files) {
      const result = await saveFile(text, name, undefined, 'eagle', saveHandle);
      if (!result) break; // cancelled
      done.push(result.handle?.name ?? name);
    }
    if (done.length) flash(`Exported ${done.join(' and ')}`);
  } catch (e) {
    showError(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ---------------------------------------------------------------------------
// CAM output

/** File ▸ CAM ▸ a job file in the user directory: run it on the board. */
async function camFromJob(key: string): Promise<void> {
  const name = key.replace(/^dir:/, '');
  try {
    await makeCam(parseCamJob(await readSource('cam', key), name));
  } catch (e) {
    showError(`${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Files of one kind in the user directory to choose from, keyed "dir:<name>". */
function dirFiles(sub: Sub): { key: string; name: string }[] {
  return userDir.list(sub).map((name) => ({ key: `dir:${name}`, name }));
}

async function readSource(sub: Sub, key: string): Promise<string> {
  return userDir.read(sub, key.replace(/^dir:/, ''));
}

/** Keep a file opened from elsewhere (a .dru, a .cam) in the user directory; whether it was added. */
async function keepInUserDir(sub: Sub, name: string, text: string): Promise<boolean> {
  if (userDir.status !== 'ready' || userDir.has(sub, name)) return false;
  try {
    await userDir.write(sub, name, text);
    return true;
  } catch (e) {
    showError(`Could not keep ${name} in ${sub}/: ${e instanceof Error ? e.message : String(e)}`, 'notice');
    return false;
  }
}

/**
 * The folder CAM and assembly files go into (chosen on the first run; kept while the project
 * is open), so everything to upload to the board house is in one place.
 */
let outputFolder: FolderHandle | undefined;

/** Save manufacturing files into the output folder (or download each); undefined if cancelled. */
async function saveOutputs(files: Map<string, string | Uint8Array>): Promise<string | undefined> {
  // (In the native app, a saved project's manufacturing files go beside it, as the command
  // line puts them: no folder to choose.)
  const path = pathOf(saveHandle);
  if (!outputFolder && path && project) outputFolder = nativeDir(dirName(path));
  let result;
  try {
    result = await saveToFolder(files, outputFolder);
  } catch (e) {
    // The folder may be gone or in use: ask for one again next time.
    outputFolder = undefined;
    throw e;
  }
  if (!result) return undefined;
  if (result.folder) outputFolder = result.folder;
  const names = [...files.keys()].join(' and ');
  return result.folder ? `Saved ${names} in ${pathOf(result.folder) ?? result.folder.name}` : `Downloaded ${names}`;
}

/** Save the bill of materials and pick-and-place list (JLCPCB's format), as two files beside the CAM zip. */
async function makeAssembly(throughHole: boolean): Promise<void> {
  if (!project?.board) return;
  if (move) commitMove();
  try {
    const { files, warnings } = assemblyFiles(project, { throughHole });
    const done = await saveOutputs(files);
    if (!done) return;
    hideError();
    flash(`${done} (bill of materials and pick-and-place)`);
    if (warnings.length) showError(`Assembly: ${warnings.join('; ')}.`, 'notice');
  } catch (e) {
    showError(`Could not make assembly files: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Run a CAM job on the board and save the files as one zip. */
async function makeCam(job: CamJob): Promise<void> {
  if (!project?.board) return;
  if (move) commitMove();
  try {
    const { files, warnings, shorts } = runCam(project, job);
    if (shorts.length) {
      const list = shorts.slice(0, 5).join('\n') + (shorts.length > 5 ? '\n…' : '');
      const what = shorts.length === 1 ? 'a short' : `${shorts.length} shorts`;
      if (!window.confirm(`The board has ${what} (copper of different nets touching); boards made from these files would have them too:\n\n${list}\n\nMake the CAM files anyway?`)) return;
    }
    const name = `${project.project.name}_CAM.zip`;
    const done = await saveOutputs(new Map([[name, zip(files)]]));
    if (!done) return;
    hideError();
    flash(`${done} (${files.size} files)`);
    if (warnings.length) showError(`CAM: ${warnings.join('; ')}.`, 'notice');
  } catch (e) {
    showError(`Could not make CAM files: ${e instanceof Error ? e.message : String(e)}`);
  }
}

camInput.addEventListener('change', async () => {
  const file = camInput.files?.[0];
  camInput.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const job = parseCamJob(text, file.name);
    await makeCam(job);
    if (await keepInUserDir('cam', file.name, text)) flash(`${statusMsg.textContent} · ${file.name} kept in the user directory's cam/`);
  } catch (e) {
    showError(`${file.name}: ${e instanceof Error ? e.message : String(e)}`);
  }
});

function confirmDiscard(): boolean {
  return !editor?.history.dirty || window.confirm(`Discard unsaved changes to ${saveName}?`);
}

function setupLibrary(): void {
  const lib = library?.lib;
  if (!lib) return;
  const kind: LibraryItemKind = lib.components.length ? 'component' : lib.symbols.length ? 'symbol' : 'footprint';
  const items = kind === 'component' ? lib.components : kind === 'symbol' ? lib.symbols : lib.footprints;
  const first = [...items].sort((a, b) => a.id.localeCompare(b.id))[0];
  libraryItem = first ? { kind, id: first.id } : undefined;
  libraryObject = first;
  libraryTab = kind;
  libraryFilter.value = '';
  renderLibraryList();
}

/** Panels and hints that depend on which view is shown. */
function setupViewChrome(): void {
  const sheets = view === 'schematic' ? project?.schematic?.sheets ?? [] : [];
  sheetField.hidden = sheets.length < 2;
  if (sheetSelect.options.length !== sheets.length) {
    sheetSelect.replaceChildren(...sheets.map((_, i) => new Option(`${i + 1}`, String(i))));
  }
  libraryPanel.hidden = view !== 'library';
  renderCopyPanel();
  renderDrawTools();
  partsPanel.hidden = !(project && view === 'schematic');
  wireBtn.hidden = !(project && (view === 'schematic' || view === 'board'));
  drcPanel.hidden = !(project?.board && view === 'board');
  if (!drcPanel.hidden) renderDrcPanel();
  ercPanel.hidden = !(project?.schematic && view === 'schematic');
  if (!ercPanel.hidden) renderErcPanel();
  renderBlocksPanel();
  renderLcscPanel();
  wireBtn.textContent = view === 'board' ? 'Route' : 'Wire';
  pourBtn.hidden = !(project?.board && view === 'board');
  viaBtn.hidden = pourBtn.hidden;
  textBtn.hidden = !(project && (view === 'board' ? project.board : view === 'schematic' ? project.schematic : undefined));
  layerField.hidden = pourBtn.hidden;
  if (!layerField.hidden) renderLayerSelect();
  wireBtn.title = view === 'board'
    ? 'Route traces (W): start on a pad, via or trace end; click adds corners; L changes layer; ends on copper of the same net, or with a double click or Esc'
    : 'Draw wires (W): click to start, click to add corners; a wire ends on a pin or wire, or with a double click or Esc';
  if (!partsPanel.hidden) renderPartsPanel();
  viewToggle.hidden = views().length < 2;
  for (const b of viewToggle.querySelectorAll('button')) {
    b.classList.toggle('active', b.dataset.view === view);
    b.hidden = !views().includes(b.dataset.view as ViewKind);
  }
  statusHint.textContent = view !== 'library'
    ? `${view === 'schematic' ? 'A adds part · W draws wires · T text · Ctrl+C/V copies · ' : 'W routes · L layer · P pours · T text · '}Drag or M moves · R rotates · F ${view === 'board' ? 'flips side' : 'mirrors'} · Del deletes · N name · V value · Ctrl+Z undo · Ctrl+S save · Space+drag pans · Home fits`
    : 'Click to select · Drag or M moves · R rotates · F mirrors · Del deletes · N name · Ctrl+Z undo · Ctrl+S save · Space+drag pans · Home fits';
  // The hint is cut off on narrow windows; the tooltip always has all of it.
  statusHint.title = statusHint.textContent;
  updateChrome();
}

/** Title, unsaved marker, project panel and toolbar button states. */
function updateChrome(): void {
  const dirty = editor?.history.dirty ?? false;
  const name = library ? library.name : project?.project.name ?? '';
  const kinds = library ? 'Library' : views().map((v) => v[0]!.toUpperCase() + v.slice(1)).join(' + ');
  docTitle.textContent = `${dirty ? '● ' : ''}${name} — ${kinds}`;
  const path = pathOf(saveHandle);
  docTitle.title = project || library ? `Saves to ${path ?? saveName}` : '';
  document.title = `${dirty ? '• ' : ''}${name} · Osprey${path ? ` — ${dirName(path)}` : ''}`;
  renderProjectPanel();
  const h = editor?.history;
  undoBtn.disabled = !h?.canUndo;
  redoBtn.disabled = !h?.canRedo;
  undoBtn.title = h?.undoLabel ? `Undo ${h.undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)';
  redoBtn.title = h?.redoLabel ? `Redo ${h.redoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)';
  saveBtn.disabled = !editor && !library;
  saveBtn.classList.toggle('dirty', dirty);
  saveBtn.title = project || library ? `Save ${saveName}${dirty ? ' (unsaved changes)' : ''} (Ctrl+S)` : 'Save (Ctrl+S)';
}

function buildScene(): Scene | undefined {
  if (view === 'library' && copySource && copyPreview) return buildLibraryScene(copySource.lib, layers, copyPreview);
  if (view === 'library') return library && libraryItem ? buildLibraryScene(library.lib, layers, { ...libraryItem, ...(shownVariant() ? { variant: shownVariant()!.name } : {}) }) : undefined;
  if (!project) return undefined;
  const ix = new ProjectIndex(project);
  if (view === 'schematic') return buildSchematicScene(project, layers, Number(sheetSelect.value || 0), ix);
  return hideAirwires(buildBoardScene(project, layers, ix, { showPours }), hiddenAirwires);
}

function rebuildScene(opts: { fit: boolean; keepSelection: boolean }): void {
  try {
    const scene = buildScene();
    index = scene ? indexScene(scene) : undefined;
    blocks = project && index ? blockShapes(project, index) : [];
    renderBlocksPanel();
    renderLcscPanel();
  } catch (e) {
    index = undefined;
    showError(`Could not display the ${view}: ${e instanceof Error ? e.message : String(e)}`);
  }
  hover = undefined;
  if (opts.keepSelection && index) {
    // Owner ids are stable across edits, so the selection survives a rebuild.
    selection.select([...selection.items].filter((id) => index!.scene.owners.has(id)), 'replace');
  } else {
    selection.clear();
  }
  // The layer list changes when it must: a new view, or an edit that adds or empties a layer
  // (e.g. airwires appearing when a trace is deleted).
  const used = `${index?.usedLayers.join(',') ?? ''}|${blocks.length ? 'blocks' : ''}|${view === 'board' && index ? airwireNets(index.scene).map((a) => `${a.net}:${a.count}`).join(',') : ''}`;
  if (!opts.keepSelection || used !== listedLayers) renderLayerList();
  listedLayers = used;
  renderInspector();
  if (opts.fit) fitView();
  requestRender();
}

/** The layers the layer panel currently lists (to know when it needs refreshing). */
let listedLayers = '';

/** Called by the editor after every change to the design (edit, undo, redo). */
function onEdited(): void {
  if (library) followLibraryItem();
  wiring?.refresh();
  routing?.refresh();
  vias?.refresh();
  // While moving or drawing, the model changes on every mouse move: check once it settles.
  if (drcResult && project && !move && !placing) {
    drcResult = drc(project);
    if (view === 'board') renderDrcPanel();
  }
  if (ercResult && project && !move && !placing) {
    ercResult = erc(project);
    if (view === 'schematic') renderErcPanel();
  }
  rebuildScene({ fit: false, keepSelection: true });
  updateChrome();
}

// ---------------------------------------------------------------------------
// Views: schematic ↔ board

/** Switch to a view, carrying the selected parts and nets across (cross-probing). */
function switchView(next: ViewKind): void {
  if (next === view || !views().includes(next)) return;
  if (move) commitMove();
  const probe = crossProbeKeys();
  showView(next, true);
  if (probe.parts.size || probe.nets.size) {
    selection.select(ownersFor(probe), 'replace');
    if (selection.size) flash(`${selection.size} matching object(s) selected in the ${next}`);
  }
}

function saveViewState(): void {
  viewStates.set(view, { cx: vp.cx, cy: vp.cy, zoom: vp.zoom, visibility, selection: [...selection.items] });
}

/** Show a view, restoring what it remembered. */
function showView(next: ViewKind, rememberCurrent: boolean): void {
  stopDrafting();
  stopText();
  stopPlacing();
  stopWiring();
  stopRouting();
  stopPouring();
  stopVias();
  if (rememberCurrent) saveViewState();
  view = next;
  const state = viewStates.get(next);
  visibility = state?.visibility ?? new Map(layers.map((l) => [l.number, l.visible]));
  setupViewChrome();
  rebuildScene({ fit: !state, keepSelection: false });
  if (state) {
    vp.cx = state.cx;
    vp.cy = state.cy;
    vp.zoom = state.zoom;
    selection.select(state.selection.filter((id) => index?.scene.owners.has(id)), 'replace');
  }
  updateChrome();
  requestRender();
  updateSampleLink();
}

/** Part and net names of the current selection. */
function crossProbeKeys(): { parts: Set<string>; nets: Set<string> } {
  const parts = new Set<string>();
  const nets = new Set<string>();
  for (const o of selectedOwners()) {
    if (o.target?.kind === 'gate') parts.add(o.target.gate.part);
    else if (o.target?.kind === 'footprint') parts.add(o.target.footprint.part);
    else if (o.net) nets.add(o.net);
  }
  return { parts, nets };
}

/** Owners in the current scene standing for these parts and nets. */
function ownersFor(keys: { parts: Set<string>; nets: Set<string> }): string[] {
  if (!index) return [];
  return [...index.scene.owners.values()]
    .filter((o) =>
      (o.target?.kind === 'gate' && keys.parts.has(o.target.gate.part)) ||
      (o.target?.kind === 'footprint' && keys.parts.has(o.target.footprint.part)) ||
      (o.net !== undefined && o.kind !== 'airwire' && keys.nets.has(o.net)))
    .map((o) => o.id);
}

/** Left panel: where the project came from, and anything the import reported. */
function renderProjectPanel(): void {
  projectPanel.replaceChildren();
  const imported = project?.project.imported;
  if (!project || (!imported && !importReport.length)) {
    projectPanel.hidden = true;
    return;
  }
  projectPanel.hidden = false;
  const h = document.createElement('h2');
  h.textContent = 'Project';
  projectPanel.append(h);
  if (imported) projectPanel.append(el('p', 'project-note', `Imported from Eagle ${imported.eagleVersion}: ${imported.from.join(' + ')}`));
  if (!importReport.length) {
    projectPanel.append(el('p', 'sync-ok', '✓ Imported without problems'));
    return;
  }
  projectPanel.append(el('p', 'sync-bad', `⚠ ${importReport.length} note(s) from the import`));
  const list = document.createElement('ul');
  list.className = 'issue-list';
  for (const msg of importReport) list.append(el('li', '', msg));
  projectPanel.append(list);
}

/** Grid spacing of the current view (`alt` = fine grid). */
function gridOf(alt = false): number {
  if (!editor) return 1.27;
  if (view === 'library') return editor.grid(libraryItem?.kind === 'footprint' ? 'board' : 'schematic', alt);
  return editor.grid(view, alt);
}

function snap(v: number, alt = false): number {
  const g = gridOf(alt);
  return Math.round(v / g) * g;
}

// ---------------------------------------------------------------------------
// Commands (verbs) on the selection

function selectedOwners(): Owner[] {
  if (!index) return [];
  return [...selection.items].map((id) => index!.scene.owners.get(id)).filter((o): o is Owner => !!o);
}

function selectedTargets(): Target[] {
  return selectedOwners().flatMap((o) => (o.target ? [o.target] : []));
}

/**
 * The point commands pivot about: a single part's origin, otherwise the centre
 * of the selection snapped to the grid (as Eagle does for groups).
 */
function pivot(): Point {
  const owners = selectedOwners();
  if (owners.length === 1 && owners[0]!.origin) return owners[0]!.origin;
  let b: Bounds | undefined;
  for (const o of owners) {
    const ob = index?.ownerBounds.get(o.id);
    if (ob) b = b ? unionBounds(b, ob) : { ...ob };
  }
  if (!b || !editor) return cursor;
  return { x: snap((b.minX + b.maxX) / 2), y: snap((b.minY + b.maxY) / 2) };
}

/**
 * The point that should land on the grid when moving: a single part's origin, or the
 * end of a single trace nearest to where it was grabbed. Undefined = snap the displacement.
 */
function snapReference(grab: Point): Point | undefined {
  const owners = selectedOwners();
  if (owners.length !== 1) return undefined;
  const o = owners[0]!;
  if (o.origin) return o.origin;
  if (o.target?.kind === 'trace' || o.target?.kind === 'wire') {
    const [a, b] = (o.target.kind === 'trace' ? o.target.trace : o.target.wire).line;
    const d1 = Math.hypot(a[0] - grab.x, a[1] - grab.y);
    const d2 = Math.hypot(b[0] - grab.x, b[1] - grab.y);
    return d1 <= d2 ? { x: a[0], y: a[1] } : { x: b[0], y: b[1] };
  }
  return undefined;
}

/** Rotation/flip pivot while moving: the snap reference if any, else the grab point on the grid. */
function pivotFor(grab: Point): Point {
  return snapReference(grab) ?? { x: snap(grab.x), y: snap(grab.y) };
}

/** Explain why a command does nothing, or return the editable targets. */
function commandTargets(verb: string): Target[] | undefined {
  if (!editable()) {
    flash(view === 'library' ? `${verb} works on symbols and footprints; components can't be edited yet` : `${verb} needs a project`);
    return undefined;
  }
  if (!editor) return undefined;
  const ts = selectedTargets();
  if (!ts.length) {
    flash(`Select something to ${verb.toLowerCase()}`);
    return undefined;
  }
  const ok = editor.editable(ts);
  if (!ok.length) {
    flash('The selection is locked');
    return undefined;
  }
  if (ok.length < ts.length) flash(`${ts.length - ok.length} locked part(s) left in place`);
  return ok;
}

function rotateCmd(quarterTurns: number): void {
  if (placing) {
    placing.rotate(quarterTurns);
    onEdited();
    return;
  }
  if (move) {
    move.session.rotate(quarterTurns);
    onEdited();
    return;
  }
  const ts = commandTargets('Rotate');
  if (ts) editor!.rotate(ts, pivot(), quarterTurns);
}

function mirrorCmd(): void {
  if (placing) {
    placing.mirror();
    onEdited();
    return;
  }
  if (move) {
    move.session.mirror();
    onEdited();
    return;
  }
  const verb = view === 'board' ? 'Flip' : 'Mirror';
  const ts = commandTargets(verb);
  if (ts) editor!.mirror(ts, pivot(), verb);
}

function deleteCmd(): void {
  if (move) return;
  const ts = commandTargets('Delete');
  if (!ts) return;
  const locked = editor!.delete(ts);
  selection.clear();
  if (locked.length) flash(`Not deleted: ${locked.join(', ')} ${locked.length > 1 ? 'are' : 'is'} locked on the board`);
}

// ---------------------------------------------------------------------------
// Copy and paste (schematic)

/** The selection as a clip, or undefined (with a message) when there's nothing to copy. */
function copyClip(verb: string): Clip | undefined {
  if (!editor || (view !== 'schematic' && view !== 'board')) {
    flash(`${verb} works in the schematic, and for vias on the board`);
    return undefined;
  }
  const clip = editor.copy(selectedTargets(), view);
  if (!clip) flash(view === 'board' ? `Select vias to ${verb.toLowerCase()} (on the board, copy and paste is for vias)` : `Select parts, wires or drawing to ${verb.toLowerCase()}`);
  return clip;
}

function describeClip(clip: Clip): string {
  const parts = clip.parts.length;
  const wires = clip.nets.reduce((n, net) => n + net.segments.reduce((m, sg) => m + sg.wires.length, 0), 0);
  const vias = clip.vias?.length ?? 0;
  const bits = [
    parts && `${parts} part${parts > 1 ? 's' : ''}`,
    wires && `${wires} wire${wires > 1 ? 's' : ''}`,
    clip.drawing.length && 'drawing',
    vias && `${vias} via${vias > 1 ? 's' : ''} on ${[...new Set(clip.vias!.map((v) => v.net))].join(', ')}`,
  ].filter(Boolean);
  return bits.join(', ') || 'selection';
}

/** Paste vias on the board: they float with the cursor until a click places them. */
function startBoardPaste(clip: Clip): void {
  if (!editor) return;
  stopVias();
  stopRouting();
  stopPouring();
  if (move) commitMove();
  const r = editor.beginBoardPaste(clip, gridOf);
  if (!r) {
    flash(clip.vias?.length ? 'Paste needs a board' : 'On the board, paste places copied vias: copy some first');
    return;
  }
  move = { session: r.session, start: { x: clip.origin[0], y: clip.origin[1] }, drag: false, paste: { targets: r.session.targets, renamed: new Map(), parts: [], libraryNotes: [] } };
  if (project) freezePours(project, true);
  selection.clear();
  canvas.classList.add('moving');
  canvas.focus({ preventScroll: true });
  updateMove(cursor, false);
  flash(`Pasting ${describeClip(clip)}: click to place · Ctrl+V again for more · Esc cancels`);
}

function startPaste(clip: Clip): void {
  if (editor && view === 'board') return startBoardPaste(clip);
  if (!editor || view !== 'schematic') {
    flash('Paste works in the schematic, and for vias on the board');
    return;
  }
  stopPlacing();
  stopWiring();
  stopRouting();
  if (move) commitMove();
  const r = editor.beginPaste(clip, Number(sheetSelect.value || 0), gridOf);
  if (!r) {
    if (clip.vias?.length) flash('Copied vias paste on the board');
    return;
  }
  move = { session: r.session, start: { x: clip.origin[0], y: clip.origin[1] }, drag: false, paste: r.pasted };
  if (project) freezePours(project, true);
  selection.clear();
  canvas.classList.add('moving');
  canvas.focus({ preventScroll: true });
  updateMove(cursor, false);
  const notes = r.pasted.libraryNotes.length ? ` (using the project's own ${r.pasted.libraryNotes.join(', ')})` : '';
  flash(`Pasting ${describeClip(clip)}: click to place · R rotates · F mirrors · Esc cancels${notes}`);
}

/** Text selected on the page (e.g. in the inspector) is copied as text, not as design. */
const pageTextSelected = () => !!window.getSelection()?.toString();

document.addEventListener('copy', (e) => {
  if (isTextEntry(e.target) || !editor || pageTextSelected()) return;
  e.preventDefault();
  const clip = copyClip('Copy');
  if (!clip) return;
  lastClip = clip;
  e.clipboardData?.setData('text/plain', JSON.stringify(clip));
  flash(`Copied ${describeClip(clip)} · Ctrl+V pastes`);
});
document.addEventListener('cut', (e) => {
  if (isTextEntry(e.target) || !editor || pageTextSelected()) return;
  e.preventDefault();
  const clip = copyClip('Cut');
  if (!clip) return;
  lastClip = clip;
  e.clipboardData?.setData('text/plain', JSON.stringify(clip));
  deleteCmd();
  flash(`Cut ${describeClip(clip)} · Ctrl+V pastes`);
});
document.addEventListener('paste', (e) => {
  if (isTextEntry(e.target) || !editor) return;
  e.preventDefault();
  pasteText(e.clipboardData?.getData('text/plain') ?? '');
});

function pasteText(text: string): void {
  const clip = text ? parseClip(text) : lastClip;
  if (clip) startPaste(clip);
  else flash('The clipboard holds no Osprey selection');
}

/**
 * Edit ▸ Copy, Cut (from the menu, not the keys): the browser's copy command fires the same
 * copy and cut events Ctrl+C and Ctrl+X do.
 */
function clipboardCmd(which: 'copy' | 'cut'): void {
  canvas.focus({ preventScroll: true });
  if (!document.execCommand(which)) flash(`Use Ctrl+${which === 'copy' ? 'C' : 'X'} (this browser doesn't let a menu ${which})`);
}

/** Edit ▸ Paste: reads the clipboard where the browser allows it, else the last copy made here. */
async function pasteCmd(): Promise<void> {
  if (!editor) return;
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    // Not allowed (or not granted): the last clip copied in this window.
  }
  pasteText(text);
}

/** Start a move. `drag` = following a held mouse button; otherwise it follows the cursor until a click. */
function beginMove(start: Point, drag: boolean): void {
  if (move || !editor) return;
  const ts = commandTargets('Move');
  if (!ts) return;
  const session = editor.beginMove(ts, gridOf, pivotFor(start), snapReference(start));
  if (!session) return;
  move = { session, start, drag };
  // Pours aren't recomputed on every mouse move; they catch up when the move ends.
  if (project) freezePours(project, true);
  canvas.classList.add('moving');
  flash(drag ? 'Moving: release to place · Esc cancels' : `Moving: click to place · R rotates · F ${view === 'board' ? 'flips' : 'mirrors'} · Esc cancels`);
}

function updateMove(p: Point, fineGrid: boolean): void {
  if (!move) return;
  move.session.moveBy({ x: p.x - move.start.x, y: p.y - move.start.y }, fineGrid);
  onEdited();
}

function commitMove(): void {
  if (!move) return;
  const m = move;
  move = undefined;
  canvas.classList.remove('moving');
  const { x, y } = m.session.offset;
  if (project) freezePours(project, false);
  m.session.commit();
  if (m.paste) {
    reselect(m.session.targets.map(subject));
    const renamed = [...m.paste.renamed].map(([a, b]) => `${a} → ${b}`);
    flash(`Pasted${renamed.length ? `: ${renamed.slice(0, 6).join(', ')}${renamed.length > 6 ? ', …' : ''}` : ''}`);
  } else {
    flash(x || y ? `Moved by ${fmtXY(round(x), round(y))}` : '');
  }
}

function cancelMove(): void {
  if (!move) return;
  const wasPaste = !!move.paste;
  if (project) freezePours(project, false);
  move.session.cancel();
  move = undefined;
  canvas.classList.remove('moving');
  flash(wasPaste ? 'Paste cancelled' : 'Move cancelled');
  if (editor) onEdited();
}

function undoCmd(): void {
  if (move) cancelMove();
  else if (editor) reselect(editor.undo());
}

function redoCmd(): void {
  if (!move && editor) reselect(editor.redo());
}

/** Select the owners standing for these model objects (those that still exist). */
function reselect(objects: object[]): void {
  if (!index || !objects.length) return;
  const wanted = new Set(objects);
  const ids = [...index.scene.owners.values()].filter((o) => o.target && wanted.has(subject(o.target))).map((o) => o.id);
  // A step made in the other view (e.g. a schematic delete undone while viewing the board)
  // reselects the same parts here by name.
  const parts = new Set<string>();
  // Gate and footprint placements both name their part.
  for (const obj of objects) if ('part' in obj && 'at' in obj) parts.add((obj as { part: string }).part);
  const probed = parts.size ? ownersFor({ parts, nets: new Set() }) : [];
  selection.select([...new Set([...ids, ...probed])], 'replace');
}

// ---------------------------------------------------------------------------
// Panels

function renderLayerList(): void {
  layerList.replaceChildren();
  if (!index) return;
  // Display choices kept in the browser: poured copper on or off (P), block outlines (Shift+B).
  const toggles: HTMLLIElement[] = [];
  if (view === 'board' && project?.nets.some((n) => n.pours?.length)) {
    toggles.push(toggleRow('pours-toggle', 'P', 'pour fill', showPours, setShowPours,
      'Show poured copper, or only the pour outlines (P). Airwires and the DRC count the copper either way.'));
  }
  if (project && view !== 'library' && blockPaths(project).length) {
    toggles.push(toggleRow('blocks-toggle', '⇧B', 'blocks', showBlocks, setShowBlocks,
      'Show the outline of each block of parts (Shift+B). B edits the block of the selected parts.'));
  }
  toggles.at(-1)?.classList.add('toggles-end');
  layerList.append(...toggles);
  for (const n of index.usedLayers) {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = isVisible(n);
    cb.addEventListener('change', () => {
      visibility.set(n, cb.checked);
      pruneHiddenSelection();
      requestRender();
    });
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = layerColor(layerMap.get(n));
    const num = document.createElement('span');
    num.className = 'layer-num';
    num.textContent = String(n);
    const name = document.createElement('span');
    name.textContent = layerName(layers, n);
    label.append(cb, sw, num, name);
    li.append(label);
    layerList.append(li);
  }
  if (view === 'board') {
    const nets = airwireNets(index.scene);
    if (nets.length) layerList.append(airwireNetsItem(nets));
  }
}

/** Supply nets: named by a supply symbol or power pin, or ground. */
function isSupplyNet(net: string): boolean {
  if (!project) return false;
  const n = project.nets.find((x) => x.name === net);
  return isGroundNet(net) || (!!n && !!supplyReason(project, n, new ProjectIndex(project)));
}

/** The "Airwires by net" list: show or hide each net's airwires. */
function airwireNetsItem(nets: AirwireNet[]): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'airwire-nets';
  const details = document.createElement('details');
  details.open = airwireNetsOpen;
  details.addEventListener('toggle', () => (airwireNetsOpen = details.open));
  const summary = document.createElement('summary');
  const hidden = nets.filter((a) => hiddenAirwires.has(a.net)).length;
  summary.textContent = `Airwires by net${hidden ? ` (${hidden} hidden)` : ''}`;
  summary.title = 'Show or hide airwires net by net, e.g. GND (a pour connects it) or VCC while routing signals';
  const actions = document.createElement('div');
  actions.className = 'airwire-actions';
  const all = document.createElement('button');
  all.type = 'button';
  all.textContent = 'All';
  all.title = 'Show the airwires of every net';
  all.addEventListener('click', () => setAirwiresHidden([...hiddenAirwires], false));
  const supplies = nets.filter((a) => isSupplyNet(a.net)).map((a) => a.net);
  const hideSupplies = document.createElement('button');
  hideSupplies.type = 'button';
  hideSupplies.textContent = 'Hide supplies';
  hideSupplies.title = supplies.length ? `Hide the airwires of ${supplies.join(', ')}` : 'No supply nets have airwires';
  hideSupplies.disabled = !supplies.length;
  hideSupplies.addEventListener('click', () => setAirwiresHidden(supplies, true));
  actions.append(all, hideSupplies);
  const ul = document.createElement('ul');
  const sorted = [...nets].sort((a, b) => Number(isSupplyNet(b.net)) - Number(isSupplyNet(a.net)) || a.net.localeCompare(b.net, undefined, { numeric: true }));
  for (const a of sorted) {
    const row = document.createElement('li');
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !hiddenAirwires.has(a.net);
    cb.addEventListener('change', () => setAirwiresHidden([a.net], !cb.checked));
    const name = document.createElement('span');
    name.textContent = a.net;
    const count = document.createElement('span');
    count.className = 'layer-num';
    count.textContent = String(a.count);
    label.append(cb, name, count);
    row.append(label);
    ul.append(row);
  }
  details.append(summary, actions, ul);
  li.append(details);
  return li;
}

function setAirwiresHidden(nets: string[], hide: boolean): void {
  if (!nets.length) return;
  for (const n of nets) {
    if (hide) hiddenAirwires.add(n);
    else hiddenAirwires.delete(n);
  }
  listedLayers = '';
  rebuildScene({ fit: false, keepSelection: true });
  const what = nets.length > 3 ? `${nets.length} nets` : nets.join(', ');
  flash(`Airwires of ${what} ${hide ? 'hidden' : 'shown'}`);
}

/** A display choice laid out like a layer row: no colour, its key where the layer number goes. */
function toggleRow(id: string, keyText: string, text: string, checked: boolean, change: (on: boolean) => void, title: string): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'display-toggle';
  const label = document.createElement('label');
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.id = id;
  cb.checked = checked;
  cb.addEventListener('change', () => change(cb.checked));
  const sw = document.createElement('span');
  sw.className = 'swatch';
  sw.style.visibility = 'hidden';
  const key = document.createElement('span');
  key.className = 'layer-num';
  key.textContent = keyText;
  const name = document.createElement('span');
  name.textContent = text;
  label.append(cb, sw, key, name);
  label.title = title;
  li.append(label);
  return li;
}

function setShowBlocks(on: boolean): void {
  showBlocks = on;
  storeSet('osprey.showBlocks', on ? 'yes' : 'no');
  const cb = document.getElementById('blocks-toggle') as HTMLInputElement | null;
  if (cb) cb.checked = on;
  requestRender();
  flash(on ? 'Block outlines shown' : 'Block outlines hidden (Shift+B shows them)');
}

function setShowPours(on: boolean): void {
  showPours = on;
  storeSet('osprey.showPours', on ? 'yes' : 'no');
  rebuildScene({ fit: false, keepSelection: true });
  const cb = document.getElementById('pours-toggle') as HTMLInputElement | null;
  if (cb) cb.checked = on;
  flash(on ? 'Pours shown filled' : 'Pours shown as outlines (P shows them filled)');
}

function setAllLayers(on: boolean): void {
  if (!index) return;
  for (const n of index.usedLayers) visibility.set(n, on);
  renderLayerList();
  pruneHiddenSelection();
  requestRender();
}

/** Drop selected objects that no longer have anything visible. */
function pruneHiddenSelection(): void {
  if (!index) return;
  const keep = [...selection.items].filter((id) =>
    (index!.ownerPrims.get(id) ?? []).some((i) => isVisible(index!.scene.prims[i]!.layer)),
  );
  if (keep.length !== selection.size) selection.select(keep, 'replace');
}

/** The library's items of one kind. */
function itemsOf(lib: O.Library, kind: LibraryItemKind): (O.Symbol | O.Footprint | O.Component)[] {
  return kind === 'component' ? lib.components : kind === 'symbol' ? lib.symbols : lib.footprints;
}

/**
 * The library list: the items of the kind chosen in the tabs (each tab shows how many there
 * are), filtered by name or description. The item shown is scrolled into view.
 */
function renderLibraryList(): void {
  const lib = library?.lib;
  libraryList.replaceChildren();
  if (!lib) return;
  const q = libraryFilter.value.trim().toLowerCase();
  const matches = (item: { id: string; description?: string }) => itemMatches(item, q);
  for (const tab of libraryTabs.querySelectorAll<HTMLButtonElement>('button')) {
    const kind = tab.dataset.kind as LibraryItemKind;
    const all = itemsOf(lib, kind).filter((i) => !i.id.endsWith('#footprint'));
    const n = q ? all.filter(matches).length : all.length;
    tab.replaceChildren(document.createTextNode(tab.title || tab.textContent!.replace(/\s*\d+$/, '')), el('span', 'count', String(n)));
    tab.setAttribute('aria-selected', String(kind === libraryTab));
  }
  const items = itemsOf(lib, libraryTab).filter((i) => !i.id.endsWith('#footprint')).filter(matches).map((i) => i.id).sort();
  if (!items.length) {
    libraryList.append(el('p', 'empty', q ? 'Nothing matches.' : `No ${libraryTab}s yet.`));
    return;
  }
  let active: HTMLButtonElement | undefined;
  for (const id of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = componentName(id);
    btn.title = id;
    btn.dataset.kind = libraryTab;
    const kind = libraryTab;
    if (copySource?.added.has(id)) btn.className = 'copied';
    if (!copyPreview && libraryItem?.kind === libraryTab && libraryItem.id === id) {
      btn.className = 'active';
      active = btn;
    }
    btn.addEventListener('click', () => showLibraryItem(kind, id));
    libraryList.append(btn);
  }
  active?.scrollIntoView({ block: 'nearest' });
}

for (const tab of libraryTabs.querySelectorAll<HTMLButtonElement>('button')) {
  // The label without its count, kept for re-rendering.
  tab.title = tab.textContent!.trim();
  tab.addEventListener('click', () => {
    libraryTab = tab.dataset.kind as LibraryItemKind;
    renderLibraryList();
  });
}

// ---------------------------------------------------------------------------
// Copying items from another library, or from a project's library
//
// The Copy panel (above the Library panel) lists the source; the Library panel below keeps
// listing the library copied into. Clicking a source item shows it (read only); Copy, or a
// double click, copies it, and the copy is marked in the list below.

const sampleProjects = Object.keys(samples).filter((p) => p.endsWith('.osprey')).sort();

/** The name of the library copied into, as its file is called. */
const destName = () => (library ? (saveHandle ? saveName : `${library.file.name}.ospreylib`) : 'this library');

/** The source's items of a kind, filtered like the library list (names and descriptions). */
function listedItems(lib: O.Library, kind: LibraryItemKind, q: string): string[] {
  return itemsOf(lib, kind).filter((i) => !i.id.endsWith('#footprint')).filter((i) => itemMatches(i, q)).map((i) => i.id).sort();
}

function itemMatches(item: { id: string; description?: string }, q: string): boolean {
  return !q || componentName(item.id).toLowerCase().includes(q) || (item.description ?? '').replace(/<[^>]*>/g, ' ').toLowerCase().includes(q);
}

function renderCopyPanel(): void {
  copyPanel.hidden = !copySource || view !== 'library';
  if (!copySource) return;
  copyRoute.replaceChildren(el('b', '', copySource.name), document.createTextNode(' → '), el('b', '', destName()));
  const q = copyFilter.value.trim().toLowerCase();
  for (const tab of copyTabs.querySelectorAll<HTMLButtonElement>('button')) {
    const kind = tab.dataset.kind as LibraryItemKind;
    tab.replaceChildren(document.createTextNode(tab.title), el('span', 'count', String(listedItems(copySource.lib, kind, q).length)));
    tab.setAttribute('aria-selected', String(kind === copyTab));
  }
  copyList.replaceChildren();
  const items = listedItems(copySource.lib, copyTab, q);
  if (!items.length) copyList.append(el('p', 'empty', q ? 'Nothing matches.' : `No ${copyTab}s in ${copySource.name}.`));
  let active: HTMLButtonElement | undefined;
  for (const id of items) {
    const kind = copyTab;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = componentName(id);
    btn.title = `${id}: click to look at it, double click to copy it`;
    btn.dataset.id = id;
    const classes = [];
    if (copySource.copied.has(`${kind}:${id}`)) classes.push('copied');
    if (copyPreview?.kind === kind && copyPreview.id === id) {
      classes.push('active');
      active = btn;
    }
    btn.className = classes.join(' ');
    btn.addEventListener('click', () => previewCopyItem(kind, id));
    btn.addEventListener('dblclick', () => copyItemFromSource(kind, id));
    copyList.append(btn);
  }
  active?.scrollIntoView({ block: 'nearest' });
  copyBtn.disabled = !copyPreview;
  copyBtn.textContent = copyPreview ? `Copy ${componentName(copyPreview.id)} ↓` : 'Copy ↓';
  copyBtn.title = copyPreview
    ? `Copy ${componentName(copyPreview.id)} into ${destName()}${copyPreview.kind === 'component' ? ', with its symbols and footprints' : ''}`
    : 'Click an item above to look at it, then copy it into the library below';
}

for (const tab of copyTabs.querySelectorAll<HTMLButtonElement>('button')) {
  tab.title = tab.textContent!.trim();
  tab.addEventListener('click', () => {
    copyTab = tab.dataset.kind as LibraryItemKind;
    // The library below shows the same kind, to compare with.
    libraryTab = copyTab;
    renderCopyPanel();
    renderLibraryList();
  });
}
copyFilter.addEventListener('input', renderCopyPanel);
copyBtn.addEventListener('click', () => {
  if (copyPreview) copyItemFromSource(copyPreview.kind, copyPreview.id);
});
$('copy-done').addEventListener('click', () => endCopying(true));

function startCopying(name: string, lib: O.Library): void {
  stopDrafting();
  copySource = { name, lib, copied: new Set(), added: new Set() };
  copyPreview = undefined;
  copyFilter.value = '';
  // Components first (copying one brings its symbols and footprints), if the source has any.
  copyTab = lib.components.some((c) => !c.id.endsWith('#footprint')) ? 'component' : lib.symbols.length ? 'symbol' : 'footprint';
  libraryTab = copyTab;
  libraryFilter.value = '';
  renderCopyPanel();
  renderLibraryList();
  flash(`Copying from ${name}: click a part above to look at it, double click or Copy to copy it into ${destName()}`);
}

function endCopying(render = false): void {
  if (!copySource) return;
  const previewing = !!copyPreview;
  copySource = undefined;
  copyPreview = undefined;
  renderCopyPanel();
  if (!render) return;
  if (!libraryItem) setupLibrary();
  else renderLibraryList();
  if (previewing || !index) rebuildScene({ fit: true, keepSelection: false });
}

/** Show a source item in the canvas (read only) and the inspector. */
function previewCopyItem(kind: LibraryItemKind, id: string): void {
  if (!copySource) return;
  stopDrafting();
  copyPreview = { kind, id };
  selection.select([], 'replace');
  renderCopyPanel();
  renderLibraryList();
  renderDrawTools();
  rebuildScene({ fit: true, keepSelection: false });
}

function copyItemFromSource(kind: LibraryItemKind, id: string): void {
  if (!copySource || !editor || !library) return;
  const res = editor.copyFromLibrary(copySource.lib, kind, id);
  if (!res) return;
  copySource.copied.add(`${kind}:${id}`);
  for (const x of [res.item.id, ...res.brought]) copySource.added.add(x);
  const name = componentName(res.item.id);
  const already = res.reused.includes(res.item.id);
  const extra = [
    res.brought.length ? `with ${res.brought.map(componentName).join(', ')}` : '',
    res.reused.filter((r) => r !== res.item.id).length ? `${res.reused.filter((r) => r !== res.item.id).map(componentName).join(', ')} already here` : '',
  ].filter(Boolean).join('; ');
  flash(already ? `${name} is already in this library, the same` : `Copied ${componentName(id)} as ${name}${extra ? ` (${extra})` : ''}`);
  // The library below shows the copy.
  libraryTab = kind;
  renderCopyPanel();
  renderLibraryList();
  renderInspector();
  libraryList.querySelector<HTMLElement>(`button[title="${CSS.escape(res.item.id)}"]`)?.scrollIntoView({ block: 'nearest' });
}

/** Start copying from a source in the Copy from list (a library or a project's library). */
async function copyFromSource(v: string): Promise<void> {
  try {
    if (v.startsWith('lib:')) {
      const name = v.slice(4);
      const lib = await librarySource(name);
      if (lib) startCopying(name, lib);
    } else if (v.startsWith('project:')) {
      const path = v.slice(8);
      startCopying(path.split('/').pop()!, readProject((await samples[path]!()) as string).library);
    }
  } catch (e) {
    showError(`Could not read ${v.replace(/^\w+:/, '')}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// The Library panel's Copy parts…: the open library is the destination, so the dialog asks only where from.
$('copy-parts-btn').addEventListener('click', () => copyPartsDialog('source'));

/** Start copying from a file: a library (kept for Add part too) or a project's library. */
function startCopyingFile(name: string, text: string): void {
  try {
    const lib = name.toLowerCase().endsWith('.osprey') ? readProject(text).library : libraryFrom(name, text);
    if (!name.toLowerCase().endsWith('.osprey')) loadedLibraries.set(name, lib);
    startCopying(name, lib);
  } catch (e) {
    showError(`Could not open ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The library last copied into from File ▸ Copy parts (offered first next time). */
const COPY_DEST_KEY = 'osprey.copy.dest';
function lastCopyDest(): string | undefined {
  try {
    return localStorage.getItem(COPY_DEST_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}
function rememberCopyDest(name: string): void {
  try {
    localStorage.setItem(COPY_DEST_KEY, name);
  } catch {
    /* not remembered */
  }
}

/**
 * File ▸ Copy parts from library…: which library to copy into (the open one, one in the user
 * directory, a new one or another file), then where from; then the Copy panel.
 */
function copyPartsDialog(step: 'dest' | 'source' = 'dest'): void {
  const dlg = document.createElement('dialog');
  dlg.className = 'info-dialog copy-dialog';
  const title = el('h2', '', '');
  const body = el('div', 'info-body', '');
  const buttons = el('div', 'info-buttons', '');
  dlg.append(title, body, buttons);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);

  const radio = (group: string, value: string, label: string, note = '', checked = false) => {
    const l = el('label', 'check-row', '');
    const r = Object.assign(document.createElement('input'), { type: 'radio', name: group, value, checked });
    l.append(r, document.createTextNode(` ${label}`));
    if (note) l.append(el('span', 'dim', ` (${note})`));
    return { label: l, input: r };
  };
  const chosenValue = (group: string) => dlg.querySelector<HTMLInputElement>(`input[name="${group}"]:checked`)?.value;
  const cancel = button('Cancel', () => dlg.close());

  /**
   * "Other file": a Choose… button that picks the file here, in this step, and shows its name;
   * choosing the option without a file picks one on going on.
   */
  const otherFile = (group: string, what: string, extensions: string[], checked: boolean) => {
    const row = radio(group, 'file', 'Other file', '', checked);
    const shown = el('span', 'chosen-file dim', `(${what})`);
    let file: OpenedFile | undefined;
    const choose = async () => {
      const f = await pickFile(what, extensions).catch((e) => void fileError(e));
      if (!f) return undefined;
      file = f;
      row.input.checked = true;
      shown.textContent = pathOf(f.handle) ?? f.name;
      shown.title = shown.textContent;
      shown.classList.remove('dim');
      return f;
    };
    const pick = button('Choose…', () => void choose());
    pick.dataset.action = `${group}-choose`;
    row.label.append(document.createTextNode(' '), pick, document.createTextNode(' '), shown);
    return { label: row.label, file: async () => file ?? choose() };
  };

  /** Step 2: where from. */
  const askSource = () => {
    title.textContent = `${step === 'dest' ? 'Step 2 of 2: c' : 'C'}opy parts into ${destName()} from which library?`;
    body.replaceChildren();
    const libs = libraryNames().filter((n) => n !== saveName);
    libs.forEach((n, i) => body.append(radio('copy-src', `lib:${n}`, n, '', i === 0).label));
    for (const p of sampleProjects) body.append(radio('copy-src', `project:${p}`, `${p.split('/').pop()} (project's library)`).label);
    const other = otherFile('copy-src', '.ospreylib, Eagle .lbr or .osprey project to copy from', ['.ospreylib', '.lbr', '.osprey'], !libs.length);
    body.append(other.label);
    const next = button('Copy from it', async () => {
      const v = chosenValue('copy-src');
      if (v === 'file') {
        const f = await other.file();
        if (!f) return;
        dlg.close();
        startCopyingFile(f.name, f.text);
      } else if (v) {
        dlg.close();
        void copyFromSource(v);
      }
    });
    next.dataset.action = 'copy-source';
    buttons.replaceChildren(cancel, next);
    next.focus();
  };

  /** Step 1: where to. */
  const askDest = () => {
    title.textContent = 'Step 1 of 2: copy parts into which library?';
    body.replaceChildren();
    const dirLibs = userDir.status === 'ready' ? userDir.list('libraries').filter((n) => n.toLowerCase().endsWith('.ospreylib')) : [];
    const last = lastCopyDest();
    const first = dirLibs.includes(last ?? '') ? last! : dirLibs[0];
    if (library) body.append(radio('copy-dest', 'open', `${destName()}`, 'open now', true).label);
    for (const n of dirLibs) {
      if (library && n === saveName) continue;
      body.append(radio('copy-dest', `dir:${n}`, n, n === last ? 'last copied into' : '', !library && n === first).label);
    }
    const fresh = radio('copy-dest', 'new', 'New library', '', !library && !first);
    const name = Object.assign(document.createElement('input'), { type: 'text', value: 'mine', placeholder: 'name' });
    name.dataset.field = 'new-library-name';
    name.addEventListener('focus', () => (fresh.input.checked = true));
    fresh.label.append(document.createTextNode(' '), name);
    const other = otherFile('copy-dest', '.ospreylib to copy into', ['.ospreylib'], false);
    body.append(fresh.label, other.label);
    if (!dirLibs.length) body.append(el('p', 'dim', 'Set up a user directory (Preferences) to keep your libraries in one place and list them here.'));
    const next = button('Next: where from →', async () => {
      const v = chosenValue('copy-dest');
      if (!v) return;
      if (v === 'open') return askSource();
      const f = v === 'file' ? await other.file() : undefined;
      if (v === 'file' && !f) return;
      // Opening the destination replaces what's open.
      if (!confirmDiscard()) return;
      if (v.startsWith('dir:')) {
        await openFromUserDir(v.slice(4), false);
        rememberCopyDest(v.slice(4));
      } else if (v === 'new') newLibrary(name.value.trim() || 'mine', false);
      else if (f) {
        openSources([f]);
        clearSampleLink();
        if (f.handle) addRecent(f.name, f.handle);
      }
      if (library) askSource();
      else dlg.close();
    });
    next.dataset.action = 'copy-dest';
    buttons.replaceChildren(cancel, next);
    next.focus();
  };

  dlg.showModal();
  if (step === 'source') askSource();
  else askDest();
}


/** The inspector while a source item is shown: what it is, where from, and Copy. */
function copyPreviewFields(src: NonNullable<typeof copySource>, item: LibraryItemRef): HTMLElement {
  const box = el('div', '', '');
  box.append(el('p', 'sel-title', componentName(item.id)), el('p', 'sel-kind', `${item.kind[0]!.toUpperCase()}${item.kind.slice(1)} in ${src.name}`));
  const table = document.createElement('table');
  table.className = 'props';
  for (const [k, v] of libraryItemProps(src.lib, item)) {
    const tr = document.createElement('tr');
    tr.append(el('th', '', k), el('td', '', v));
    table.append(tr);
  }
  box.append(table);
  const copied = src.copied.has(`${item.kind}:${item.id}`);
  const b = button(copied ? `Copied into ${destName()} ✓` : `Copy into ${destName()}`, () => copyItemFromSource(item.kind, item.id));
  b.dataset.action = 'copy-item';
  b.disabled = copied;
  const row = el('div', 'sel-actions', '');
  row.append(b);
  box.append(row);
  box.append(el('p', 'hint', item.kind === 'component'
    ? 'Copying a component brings the symbols and footprints it uses. Items this library already has, the same, are used as they are; different ones with the same name are copied as NAME-2.'
    : 'Shown from the source, read only. Click an item in the Library list below to go back to editing.'));
  return box;
}

/** A link to another item of the library: shows it (and its tab). */
function itemLink(kind: LibraryItemKind, id: string): HTMLButtonElement {
  const b = button(componentName(id), () => showLibraryItem(kind, id));
  b.className = 'link';
  b.title = `Open ${kind} ${componentName(id)}`;
  b.dataset.link = `${kind}:${id}`;
  return b;
}

/** A line of links, at most `max` (then "+ n more"). */
function linkLine(label: string, links: HTMLElement[], max = 40): HTMLElement {
  const p = document.createElement('p');
  p.className = 'links';
  p.append(el('span', 'sep', `${label}: `));
  links.slice(0, max).forEach((a, i) => p.append(...(i ? [el('span', 'sep', ', '), a] : [a])));
  if (links.length > max) p.append(el('span', 'sep', ` and ${links.length - max} more`));
  return p;
}

/** For a symbol or footprint: the components that use it, as links. */
function usedByLine(lib: O.Library, kind: 'symbol' | 'footprint', id: string): HTMLElement {
  const users = lib.components
    .filter((c) => (kind === 'symbol' ? c.gates.some((g) => g.symbol === id) : c.variants.some((v) => v.footprint === id)))
    .map((c) => c.id)
    .sort();
  if (!users.length) return el('p', 'links', 'Not used by any component yet.');
  return linkLine('Used by', users.map((u) => itemLink('component', u)));
}

const KIND_LABEL: Record<Owner['kind'], string> = {
  gate: 'Part (gate)',
  wire: 'Net wire',
  'bus-wire': 'Bus wire',
  junction: 'Junction',
  netlabel: 'Net label',
  footprint: 'Part (footprint)',
  trace: 'Trace',
  via: 'Via',
  pour: 'Copper pour',
  drawing: 'Drawing',
  label: 'Smashed text',
  pin: 'Pin',
  pad: 'Pad',
  libgate: 'Gate',
  airwire: 'Airwire (computed)',
  'library-item': 'Library item',
};

function renderInspector(): void {
  inspector.replaceChildren();
  statusSel.textContent = selection.size ? `${selection.size} selected` : '';
  const owners = selectedOwners();

  if (owners.length === 0 && view === 'library' && copySource && copyPreview) {
    inspector.append(copyPreviewFields(copySource, copyPreview));
    return;
  }
  if (owners.length === 0) {
    const hint = document.createElement('div');
    hint.className = 'hint';
    hint.innerHTML =
      '<p>Nothing selected.</p>' +
      '<p>Click an object to select it. Drag left-to-right to select objects fully inside the box, ' +
      'right-to-left to select anything the box touches. Hold Shift to add, Ctrl to toggle.</p>' +
      (editable()
        ? '<p>Then act on the selection: drag it or press <b>M</b> to move, <b>R</b> to rotate, ' +
          `<b>F</b> to ${view === 'board' ? 'flip to the other side' : 'mirror'}, <b>Del</b> to delete.</p>`
        : '');
    if (view === 'library' && library) inspector.append(libraryNameFields(library.file));
    if (view === 'library' && library && libraryItem && libraryObject && editor) {
      const kind = libraryItem.kind;
      const obj = libraryObject as O.Symbol | O.Footprint | O.Component;
      const dup = button(`Duplicate ${kind}`, () => {
        const copy = editor!.duplicateLibraryItem(kind, obj);
        showLibraryItem(kind, copy.id);
        flash(`Duplicated ${componentName(obj.id)} as ${componentName(copy.id)}${kind === 'component' ? ' (same symbols and footprints)' : ''}: rename it above`);
      });
      dup.dataset.action = 'duplicate';
      dup.title = kind === 'component'
        ? 'Make a copy of this component, using the same symbols and footprints'
        : `Make a copy of this ${kind} to change`;
      const row = document.createElement('div');
      row.className = 'sel-actions';
      row.append(dup);
      inspector.append(row);
    }
    if (view === 'library' && library && (libraryItem?.kind === 'symbol' || libraryItem?.kind === 'footprint')) {
      inspector.append(usedByLine(library.lib, libraryItem.kind, libraryItem.id));
    }
    const c = shownComponent();
    if (c) {
      inspector.append(...componentFields(c));
      inspector.append(hint);
      return;
    }
    if (view === 'library' && library && libraryItem) {
      const table = document.createElement('table');
      table.className = 'props';
      for (const [k, v] of libraryItemProps(library.lib, libraryItem)) {
        const tr = document.createElement('tr');
        tr.append(el('th', '', k), el('td', '', v));
        table.append(tr);
      }
      inspector.append(table);
    }
    inspector.append(hint);
    return;
  }

  if (owners.length === 1) {
    const o = owners[0]!;
    inspector.append(el('p', 'sel-title', o.label), el('p', 'sel-kind', KIND_LABEL[o.kind]));
  } else {
    const counts = new Map<string, number>();
    for (const o of owners) counts.set(KIND_LABEL[o.kind], (counts.get(KIND_LABEL[o.kind]) ?? 0) + 1);
    inspector.append(
      el('p', 'sel-title', `${owners.length} objects`),
      el('p', 'sel-kind', [...counts].map(([k, n]) => `${n} × ${k}`).join(', ')),
    );
  }

  inspector.append(...commandButtons());
  const bf = blockField();
  if (bf) inspector.append(bf);

  // Traces (one or several): width and layer, editable together.
  const traces = editable() && owners.every((o) => o.target?.kind === 'trace') ? owners.map((o) => (o.target as { trace: O.Trace }).trace) : [];
  if (traces.length > 1) inspector.append(traceFields(traces));

  if (owners.length === 1) {
    const fields = propertyFields(owners[0]!);
    if (fields) inspector.append(fields.table);
    if (traces.length === 1) {
      inspector.append(traceFields(traces));
      fields?.covers.add('Width').add('Layer');
    }
    const t = owners[0]!.target;
    if (t?.kind === 'wire' && !t.bus && editable() && 'pins' in t.segment) inspector.append(wireLabelField(t.segment as O.Segment, t.wire));
    const table = document.createElement('table');
    table.className = 'props';
    for (const [k, v] of owners[0]!.props) {
      if (fields?.covers.has(k)) continue;
      const tr = document.createElement('tr');
      tr.append(el('th', '', k), el('td', '', v));
      table.append(tr);
    }
    inspector.append(table);
  }

  const actions = document.createElement('div');
  actions.className = 'sel-actions';
  actions.append(button('Zoom to selection', zoomToSelection), button('Clear', () => selection.clear()));
  inspector.append(actions);

  if (owners.length > 1) {
    const list = document.createElement('ul');
    list.className = 'sel-list';
    for (const o of owners.slice(0, 200).sort((a, b) => a.label.localeCompare(b.label))) {
      const li = document.createElement('li');
      li.append(button(o.label, () => selection.select([o.id], 'replace')));
      list.append(li);
    }
    inspector.append(list);
  }
}

/** Width and copper layer of traces, for one or several (each change is one undo step). */
function traceFields(traces: O.Trace[]): HTMLTableElement {
  const ed = editor!;
  const table = document.createElement('table');
  table.className = 'props fields';
  const row = (label: string, control: HTMLElement) => {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.append(control);
    tr.append(el('th', '', label), td);
    table.append(tr);
  };
  const what = traces.length > 1 ? `${traces.length} traces` : 'Trace';
  const widths = new Set(traces.map((t) => t.width));
  const width = widths.size === 1 ? traces[0]!.width : undefined;
  row('Width', widthPicker(width, { mixed: widths.size > 1 }, (mm) => {
    const err = ed.setTraces(traces, { width: mm });
    if (!err) flash(`${what}: width ${widthLabel(mm!)}${mm! < MIN_PRACTICAL_WIDTH ? ' (narrower than 5 mil, beyond what JLCPCB reliably makes)' : ''}`);
    return err;
  }));
  const layers = new Set(traces.map((t) => t.layer));
  const layerSel = document.createElement('select');
  layerSel.dataset.field = 'layer';
  layerSel.setAttribute('aria-label', 'Trace layer');
  if (layers.size > 1) layerSel.append(Object.assign(new Option('(mixed)', 'mixed'), { disabled: true }));
  for (const l of boardCopper()) layerSel.append(new Option(l.replace('copper.', ''), l));
  layerSel.value = layers.size === 1 ? traces[0]!.layer : 'mixed';
  layerSel.addEventListener('change', () => {
    const err = ed.setTraces(traces, { layer: layerSel.value });
    flash(err ?? `${what}: moved to ${layerSel.value.replace('copper.', '')} (DRC lists anything this disconnects or crowds)`);
    canvas.focus({ preventScroll: true });
  });
  row('Layer', layerSel);
  return table;
}

/** "Show label" for a schematic wire: its piece of wiring shows the net's name, or not. */
function wireLabelField(seg: O.Segment, wire: O.Wire): HTMLTableElement {
  const table = document.createElement('table');
  table.className = 'props fields';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.dataset.field = 'show-label';
  cb.checked = (seg.labels?.length ?? 0) > 0;
  cb.title = "Show the net's name on this piece of wiring. Nets connect by name either way.";
  cb.addEventListener('change', () => {
    editor!.setWireLabel(seg, wire, cb.checked);
    flash(cb.checked ? 'Net label shown: drag it to move it' : 'Net label hidden');
    canvas.focus({ preventScroll: true });
  });
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.append(cb);
  tr.append(el('th', '', 'Show label'), td);
  table.append(tr);
  return table;
}

/** The verbs available for the current selection. */
function commandButtons(): HTMLElement[] {
  if (!editable() || !editor) return [];
  const ts = selectedTargets();
  if (!ts.length) return [];
  const editableTs = editor.editable(ts);
  const out: HTMLElement[] = [];
  if (editableTs.length < ts.length) {
    out.push(el('p', 'locked-note', editableTs.length ? 'Locked parts will stay in place.' : 'Locked on the board.'));
  }
  const grid = document.createElement('div');
  grid.className = 'commands';
  const cmd = (label: string, key: string, run: () => void) => {
    const b = button('', run);
    b.disabled = !editableTs.length;
    b.append(document.createTextNode(label));
    const k = document.createElement('kbd');
    k.textContent = key;
    b.append(k);
    b.title = `${label} (${key})`;
    return b;
  };
  grid.append(
    cmd('Move', 'M', () => beginMove(pivot(), false)),
    cmd('Rotate', 'R', () => rotateCmd(1)),
    cmd(view === 'board' ? 'Flip side' : 'Mirror', 'F', mirrorCmd),
    cmd('Delete', 'Del', deleteCmd),
  );
  // Smash/unsmash applies to parts: detach (or reattach) their name/value texts.
  const parts = editableTs.flatMap((t) => (t.kind === 'gate' ? [t.gate] : t.kind === 'footprint' ? [t.footprint] : []));
  if (parts.length) {
    const allSmashed = parts.every((p) => p.smashed || (p.labels?.length ?? 0) > 0);
    const b = button(allSmashed ? 'Unsmash' : 'Smash', () => smashCmd(!allSmashed));
    b.title = allSmashed
      ? 'Reattach the name and value texts to the part'
      : 'Detach the name and value texts so they can be moved on their own';
    grid.append(b);
  }
  // Lock/unlock board footprints: works on locked ones too (that's how they get unlocked).
  const fps = ts.flatMap((t) => (t.kind === 'footprint' ? [t.footprint] : []));
  if (fps.length) {
    const allLocked = fps.every((f) => f.locked);
    const b = button(allLocked ? 'Unlock' : 'Lock', () => lockCmd(!allLocked));
    b.title = allLocked
      ? 'Let the part be moved, rotated, deleted and placed again'
      : 'Keep the part where it is: move, rotate, delete, Place and Arrange leave it alone';
    grid.append(b);
  }
  out.push(grid);
  return out;
}

/** Parts of the selection (by their symbols, footprints or labels). */
function selectedParts(): string[] {
  const out = new Set<string>();
  for (const t of selectedTargets()) {
    if (t.kind === 'gate') out.add(t.gate.part);
    else if (t.kind === 'footprint') out.add(t.footprint.part);
    else if (t.kind === 'label') out.add(t.placement.part);
  }
  return [...out];
}

/**
 * The block of the selected parts: typing a path ("rx/frontend") puts them all in it, a new
 * block or an existing one (offered as you type); empty takes them out. With the parts in one
 * block, buttons select the whole block, or the block it is in.
 */
function blockField(): HTMLElement | undefined {
  if (!editable() || !editor || !project) return undefined;
  const names = selectedParts();
  if (!names.length) return undefined;
  const parts = names.map((n) => project!.parts.find((p) => p.name === n)).filter((p): p is O.Part => !!p);
  const paths = new Set(parts.map((p) => blockOf(p) ?? ''));
  // The whole of one block selected (its parts and the blocks inside it): the field renames it.
  const whole = wholeBlock(names);
  const common = whole ?? (paths.size === 1 ? [...paths][0]! : undefined);
  const wrap = document.createElement('div');
  wrap.className = 'block-field';
  const table = document.createElement('table');
  table.className = 'props fields';
  const input = document.createElement('input');
  input.type = 'text';
  input.value = common ?? '';
  input.placeholder = common === undefined ? 'mixed' : 'none';
  input.dataset.field = 'block';
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Block');
  input.title = whole
    ? `Rename block ${whole}: the blocks inside it follow. A path (rx/${whole}) moves it inside another; empty dissolves it.`
    : 'The block these parts belong to: a name, or a path such as rx/frontend for a block inside another. Empty takes them out.';
  const list = document.createElement('datalist');
  list.id = 'block-paths';
  for (const p of blockPaths(project)) list.append(new Option(p));
  input.setAttribute('list', list.id);
  const done = () => canvas.focus({ preventScroll: true });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (input.value === (common ?? '')) return done();
      if (whole) {
        const n = editor!.renameBlock(whole, input.value);
        const to = normalizeBlockPath(input.value);
        flash(!n ? 'No change' : to ? `Block ${whole} renamed to ${to}` : `Block ${whole} dissolved`);
        return done();
      }
      const n = editor!.setBlock(names, input.value);
      const path = blockOf(parts[0]!);
      flash(!n ? 'No change' : path ? `${n} part(s) put in block ${path}` : `${n} part(s) taken out of their blocks`);
      done();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      input.value = common ?? '';
      done();
    }
  });
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.append(input, list);
  tr.append(el('th', '', 'Block'), td);
  table.append(tr);
  wrap.append(table);
  if (common) {
    const actions = document.createElement('div');
    actions.className = 'sel-actions';
    if (!whole) {
      const sel = button(`Select block ${common.slice(common.lastIndexOf('/') + 1)}`, () => selectBlock(common));
      sel.title = `Select every part in ${common}, blocks inside it included`;
      actions.append(sel);
    }
    const parent = common.includes('/') ? common.slice(0, common.lastIndexOf('/')) : undefined;
    if (parent) {
      const up = button(`Select ${parent.slice(parent.lastIndexOf('/') + 1)}`, () => selectBlock(parent));
      up.title = `Select every part in ${parent}, the block this one is in`;
      actions.append(up);
    }
    if (actions.children.length) wrap.append(actions);
  }
  return wrap;
}

/**
 * The block these parts make up, if they are exactly one block and the blocks inside it: the
 * deepest block holding all of them, when it holds no others.
 */
function wholeBlock(names: string[]): string | undefined {
  if (!project) return undefined;
  const chosen = new Set(names);
  const paths = names.map((n) => blockOf(project!.parts.find((p) => p.name === n)!));
  if (paths.some((p) => !p)) return undefined;
  // The longest path every part's block is in.
  let prefix = paths[0]!.split('/');
  for (const p of paths) {
    const s = p!.split('/');
    let i = 0;
    while (i < prefix.length && i < s.length && prefix[i] === s[i]) i++;
    prefix = prefix.slice(0, i);
  }
  if (!prefix.length) return undefined;
  const block = prefix.join('/');
  const members = project.parts.filter((p) => inBlock(blockOf(p), block));
  // Only when the block has blocks inside: a plain block's parts already show its name.
  if (!members.some((p) => blockOf(p) !== block)) return undefined;
  return members.every((p) => chosen.has(p.name)) ? block : undefined;
}

/**
 * The Blocks panel: the block tree, each block in its outline's colour with its part count
 * (click selects it), and Suggest, which gives the parts without a block one.
 */
function renderBlocksPanel(): void {
  blocksPanel.hidden = !(project && (view === 'schematic' || view === 'board'));
  if (blocksPanel.hidden || !project) return;
  (document.getElementById('blocks-suggest') as HTMLButtonElement).disabled = !editable();
  const placeBtn = document.getElementById('blocks-place') as HTMLButtonElement;
  placeBtn.hidden = !(view === 'board' && project.board);
  placeBtn.disabled = !editable();
  blocksList.replaceChildren();
  const paths = blockPaths(project);
  if (!paths.length) {
    blocksList.append(el('div', 'empty', 'No blocks yet. Suggest makes a first cut from the wiring; B puts the selected parts in a block.'));
    return;
  }
  const colors = blockColors(project);
  const ix = new ProjectIndex(project);
  const placed = project.parts.filter((p) => ix.variantOf(p)?.footprint);
  for (const path of paths) {
    const depth = path.split('/').length - 1;
    const own = placed.filter((p) => blockOf(p) === path).length;
    const all = placed.filter((p) => inBlock(blockOf(p), path)).length;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'block-row';
    b.style.paddingLeft = `${4 + depth * 14}px`;
    const sw = document.createElement('span');
    sw.className = 'block-swatch';
    sw.style.borderColor = colors.get(path) ?? '';
    b.append(sw, el('span', 'block-name', path.slice(path.lastIndexOf('/') + 1)), el('span', 'block-count', all === own ? `${all}` : `${own} · ${all}`));
    b.title = all === own ? `${path}: ${all} part(s). Click to select them.` : `${path}: ${own} part(s) of its own, ${all} with the blocks inside it. Click to select them all.`;
    b.addEventListener('click', () => selectBlock(path));
    blocksList.append(b);
  }
}

function suggestBlocksCmd(): void {
  if (!editor || !editable()) return;
  const n = editor.suggestBlocks();
  flash(n ? `Suggested blocks for ${n} part(s): adjust with B, undo with Ctrl+Z` : 'Every part has a block already');
}

// ---------------------------------------------------------------------------
// Placement (edit/autoplace.ts): worked out in a worker (app/place-worker.ts), applied as one
// undo step. The layout rules are Preferences ▸ Placement, kept in this browser.

/** The layout rules for placing and routing (Preferences ▸ Placement), defaults where unset. */
function placePrefs(): PlacePrefs {
  const get = (k: string) => {
    try {
      return localStorage.getItem(`osprey.place.${k}`);
    } catch {
      return null;
    }
  };
  const gap = Number(get('bodyGap'));
  const under = get('groundViasUnder');
  return {
    bodyGap: get('bodyGap') !== null && Number.isFinite(gap) && gap >= 0 ? gap : DEFAULT_PLACE_PREFS.bodyGap,
    groundPinDown: get('groundPinDown') === null ? DEFAULT_PLACE_PREFS.groundPinDown : get('groundPinDown') === '1',
    groundViasUnder: under === 'allow' || under === 'prefer' || under === 'no' ? under : DEFAULT_PLACE_PREFS.groundViasUnder,
  };
}
function setPlacePref(k: keyof PlacePrefs, v: string): void {
  try {
    localStorage.setItem(`osprey.place.${k}`, v);
  } catch {
    /* not remembered */
  }
}

/** A placement being worked out, if one is. */
/** A placement being worked out, if one is, and its progress panel. */
let placeJob: { job: PlaceJob; panel: HTMLElement } | undefined;

/**
 * The progress panel while placing: what is going on, a bar, and Cancel (Esc too). Placing
 * runs in workers (app/place-jobs.ts), so the editor stays usable; a change to the board
 * meanwhile means the result is not applied.
 */
function placePanel(polish: boolean, cancel: () => void): { panel: HTMLElement; show: (p: PlaceProgress) => void } {
  const panel = el('div', 'place-progress', '');
  panel.setAttribute('role', 'status');
  const label = el('div', 'place-progress-label', polish ? 'Polishing the placement…' : 'Placing…');
  const bar = Object.assign(document.createElement('progress'), { max: 1, value: 0 });
  const stop = button('Cancel', cancel);
  stop.title = 'Stop placing: nothing changes (Esc)';
  panel.append(label, bar, stop);
  document.body.append(panel);
  return {
    panel,
    show: (p) => {
      label.textContent = `${p.what}…`;
      bar.value = p.fraction;
    },
  };
}

/** Cancel placing, if it is under way (Esc, or the panel's Cancel). */
function cancelPlacing(): boolean {
  if (!placeJob) return false;
  placeJob.job.cancel();
  return true;
}

/** Place the board's unlocked parts (or polish the placement as it is), in workers. */
function placeCmd(polish = false): void {
  if (!editor || !editable() || view !== 'board' || !project?.board) return;
  if (placeJob) {
    flash('Placing is already under way: Cancel it first');
    return;
  }
  if (move) commitMove();
  // A fresh seed every time, so placing again gives a new layout; it's reported, so a layout
  // can be made again (the CLI's place seed=).
  const seed = 1 + Math.floor(Math.random() * 999_999);
  const opts = { prefs: placePrefs(), polish, seed };
  const done = (parts: number) => {
    const a = project?.board && boardArea(project.board);
    flash(parts ? `${polish ? 'Polished' : 'Placed'} ${parts} part(s)${a ? ` on a ${(Math.round((a.outline.maxX - a.outline.minX) * 100) / 100)} × ${(Math.round((a.outline.maxY - a.outline.minY) * 100) / 100)} mm board` : ''} (seed ${seed}): undo with Ctrl+Z` : 'No unlocked parts to place');
  };
  if (typeof Worker === 'undefined') {
    done(editor.autoplace(undefined, opts).parts);
    return;
  }
  const ed = editor;
  const text = writeProject(project);
  const ui = placePanel(polish, () => cancelPlacing());
  const job = new PlaceJob(text, opts, () => new Worker(new URL('./app/place-worker.ts', import.meta.url), { type: 'module' }), ui.show);
  placeJob = { job, panel: ui.panel };
  const finish = () => {
    ui.panel.remove();
    placeJob = undefined;
  };
  job.done.then((plan) => {
    finish();
    // The design changed meanwhile: the plan is for a board that no longer is.
    if (editor !== ed || !project || writeProject(project) !== text) return flash('The board changed while placing: nothing applied. Place again.');
    if (!plan) return done(0);
    done(ed.applyPlacement(plan));
  }, (e: unknown) => {
    finish();
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === 'cancelled') return flash('Placing cancelled: nothing changed');
    showError(`Placing failed: ${msg}`);
  });
}
const placeBlocksCmd = () => placeCmd(false);

/**
 * The JLCPCB parts panel: how many parts have LCSC part numbers, the ones Assign would give
 * (chip resistors and capacitors, from the Basic parts table), and the parts still without one
 * and why. Clicking a row selects the part.
 */
function renderLcscPanel(): void {
  const panel = $('lcsc-panel');
  panel.hidden = !(project && (view === 'schematic' || view === 'board'));
  if (panel.hidden || !project) return;
  const tht = $<HTMLInputElement>('lcsc-tht');
  tht.checked = lcscThroughHole();
  const all = lcscStatus(project, undefined, { throughHole: tht.checked });
  const aside = all.filter((s) => 'throughHole' in s).length;
  const status = all.filter((s) => !('throughHole' in s));
  const has = status.filter((s) => 'lcsc' in s).length;
  const can = status.filter((s): s is Extract<LcscStatus, { match: unknown }> => 'match' in s);
  const wrong = status.filter((s): s is Extract<LcscStatus, { wrong: string }> => 'wrong' in s);
  const missing = status.filter((s): s is Extract<LcscStatus, { missing: string }> => 'missing' in s);
  const assign = $<HTMLButtonElement>('lcsc-assign');
  assign.disabled = !(can.length || wrong.length) || !editable();
  const summary = $('lcsc-summary');
  summary.className = `drc-summary ${missing.length || can.length || wrong.length ? 'bad' : 'ok'}`;
  summary.textContent = `${has} of ${status.length} parts have LCSC numbers${can.length ? `; Assign gives ${can.length} more` : ''}${wrong.length ? `; ${wrong.length} ${wrong.length > 1 ? 'have numbers' : 'has a number'} for another value or package (Assign fixes)` : ''}${missing.length ? `; ${missing.length} need one by hand` : ''}.${aside ? ` ${aside} through-hole part${aside > 1 ? 's' : ''} left out.` : ''}`;
  const list = $('lcsc-list');
  list.replaceChildren();
  const row = (part: string, kind: string, cls: string, text: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.append(el('span', cls ? `drc-kind ${cls}` : 'drc-kind', kind), document.createTextNode(`${part}: ${text}`));
    b.addEventListener('click', () => selection.select(ownersFor({ parts: new Set([part]), nets: new Set() }), 'replace'));
    list.append(b);
  };
  for (const s of wrong) {
    row(s.part, 'Wrong', 'warning', `${s.wrong} is ${describePassive(s.is).replace(/^C\d+ · /, '').replace(/ · (Basic|Preferred)$/, '')}${s.replacement ? ` → ${describePassive(s.replacement)}` : `; Assign removes it (${s.why})`}`);
  }
  for (const s of can) row(s.part, 'Assign', 'warning', describePassive(s.match));
  for (const s of missing) row(s.part, 'Missing', '', s.missing);
}

/** Whether the JLCPCB parts panel lists through-hole parts (remembered in this browser; off by default). */
function lcscThroughHole(): boolean {
  try {
    return localStorage.getItem('osprey.lcsc.throughHole') === '1';
  } catch {
    return false;
  }
}
$<HTMLInputElement>('lcsc-tht').addEventListener('change', (e) => {
  try {
    localStorage.setItem('osprey.lcsc.throughHole', (e.target as HTMLInputElement).checked ? '1' : '0');
  } catch {
    /* not remembered */
  }
  renderLcscPanel();
});

function assignLcscCmd(): void {
  if (!editor || !editable()) return;
  const done = editor.assignLcsc();
  const fixed = done.filter((d) => d.was !== undefined);
  const removed = fixed.filter((d) => !d.lcsc).length;
  const given = done.length - fixed.length;
  const parts = [
    given ? `assigned ${given}` : '',
    fixed.length - removed ? `replaced ${fixed.length - removed} wrong` : '',
    removed ? `removed ${removed} wrong (no table part for the value)` : '',
  ].filter(Boolean);
  flash(done.length ? `LCSC part numbers: ${parts.join(', ')}; undo with Ctrl+Z` : 'Nothing to assign');
}

/** Select every part of a block (blocks inside it included) in the current view. */
function selectBlock(path: string): void {
  if (!project) return;
  const parts = new Set(project.parts.filter((p) => inBlock(blockOf(p), path)).map((p) => p.name));
  selection.select(ownersFor({ parts, nets: new Set() }), 'replace');
  flash(`Block ${path}: ${parts.size} part(s)`);
}

function smashCmd(on: boolean): void {
  if (!editor) return;
  const n = editor.setSmashed(selectedTargets(), on);
  flash(n ? `${on ? 'Smashed' : 'Unsmashed'} ${n} part(s)` : `Nothing to ${on ? 'smash' : 'unsmash'}`);
}

function lockCmd(on: boolean): void {
  if (!editor) return;
  const n = editor.setLocked(selectedTargets(), on);
  flash(n ? `${on ? 'Locked' : 'Unlocked'} ${n} part(s)` : `Nothing to ${on ? 'lock' : 'unlock'}`);
}

/**
 * Editable properties of a selected object: part name and value, or net name.
 * Enter applies (one undo step, in both schematic and board); Esc cancels.
 * Returns the rows and the names of read-only props they replace.
 */
function propertyFields(o: Owner): { table: HTMLTableElement; covers: Set<string> } | undefined {
  if (!editable() || !editor) return undefined;
  if (o.target?.kind === 'pour') return pourFields(o.target.pour, o.target.net.name);
  if (o.target?.kind === 'pin') return pinFields(o.target.symbol, o.target.pin);
  if (o.target?.kind === 'drawing' && (view === 'library' || 'text' in o.target.graphic)) return graphicFields(o.target);
  if (o.target?.kind === 'pad') return padFields(o.target.footprint, o.target.pad);
  if (o.target?.kind === 'libgate') return gateFields(o.target.component, o.target.gate);
  if (o.target?.kind === 'drawing' && 'line' in o.target.graphic) return lineFields(o.target.graphic, o.target.container);
  const ed = editor;
  // A commit returns an error message, undefined when done, or (asked first) null when cancelled.
  const rows: [label: string, field: string, value: string, commit: (v: string) => string | undefined | Promise<string | undefined | null>][] = [];
  const covers = new Set<string>();
  const part = o.target?.kind === 'gate' ? o.target.gate.part : o.target?.kind === 'footprint' ? o.target.footprint.part : undefined;
  if (part !== undefined) {
    const value = o.props.find(([k]) => k === 'Value')?.[1] ?? '';
    rows.push(['Name', 'name', part, (v) => ed.renamePart(part, v)]);
    rows.push(['Value', 'value', value, (v) => ed.setValue(part, v)]);
    // The LCSC part number assembly files give the board house (JLCPCB) to pick the part.
    rows.push(['LCSC part', 'lcsc', project?.parts.find((p) => p.name === part)?.attributes?.LCSC ?? '', (v) => ed.setLcsc(part, v)]);
    for (const k of ['Name', 'Part', 'Value', 'LCSC']) covers.add(k);
  } else if (o.net !== undefined && o.kind !== 'bus-wire' && o.kind !== 'airwire') {
    const net = o.net;
    // Wiring of a net that appears in several places (connected by name): rename all, or this piece only.
    const t = o.target;
    const seg = (t?.kind === 'wire' || t?.kind === 'netlabel' || t?.kind === 'junction') && 'pins' in t.segment ? (t.segment as O.Segment) : undefined;
    const netObj = project?.nets.find((n) => n.name === net);
    const pieces = netObj?.segments?.length ?? 0;
    const via = t?.kind === 'via' ? t.via : undefined;
    rows.push(['Net', 'net', net, (v) => {
      const name = v.trim();
      if (!netObj || name === net) return ed.renameNet(net, v);
      const into = project?.nets.find((n) => n !== netObj && sameNetName(n.name, name));
      if (via) {
        // A via on a net with other copper or connections: connect just it, or rename the net.
        if (viaAlone(netObj, via)) return ed.renameNet(net, v);
        if (supplyReason(project!, netObj, editor!.index())) return ed.renameVia(netObj, via, v);
        return askRenameScope(
          `${net} has other copper or connections. ${into ? `Connect only this via to ${into.name}` : `Put only this via on a new net ${name}`}, or rename all of ${net}${into ? ` (joining ${into.name})` : ''}?`,
          `Rename all of ${net}`,
          into ? `Connect this via to ${into.name}` : 'Just this via',
        ).then((scope) => (scope === 'one' ? ed.renameVia(netObj, via, v) : scope === 'all' ? ed.renameNet(net, v) : null));
      }
      if (!seg || pieces < 2) return ed.renameNet(net, v);
      return askRenameScope(
        `${net} is connected by name in ${pieces} places. Rename all of them to ${name}, or only the wiring you selected (it disconnects from the rest of ${net})?`,
        `All ${pieces}`,
        'Just this one',
      ).then((scope) => (scope === 'one' ? ed.renameSegment(netObj, seg, v) : scope === 'all' ? ed.renameNet(net, v) : null));
    }]);
    for (const k of ['Net', 'Signal']) covers.add(k);
  }
  if (!rows.length) return undefined;

  const table = document.createElement('table');
  table.className = 'props fields';
  for (const [label, field, value, commit] of rows) {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.dataset.field = field;
    input.spellcheck = false;
    input.setAttribute('aria-label', label);
    const done = () => canvas.focus({ preventScroll: true });
    input.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (input.value === value) return done();
        const err = await commit(input.value);
        if (err === null) {
          input.focus();
          return;
        }
        if (err) {
          input.classList.add('invalid');
          flash(err);
        } else {
          // A net renamed to a name in use joins that net: say so (the undo step names it).
          const undo = editor?.history.undoLabel;
          const lcsc = field === 'value' ? editor?.lcscNote : undefined;
          flash(
            field === 'net' && undo?.startsWith('Join net') ? `${undo.replace(/^Join/, 'Joined')}: connected by name`
            : field === 'net' && undo?.startsWith('Move wiring of') ? `${undo.replace(/^Move/, 'Moved')}: connected by name, no longer to the rest of ${value}`
            : field === 'net' && undo?.startsWith('Move via of') ? `${undo.replace(/^Move/, 'Moved')} (DRC lists copper still joining it to ${value})`
            : field === 'net' && undo?.startsWith('Rename wiring of') ? `${undo.replace(/^Rename/, 'Renamed')}: no longer connected to the rest of ${value} (DRC lists board copper still joining them)`
            : lcsc ? `Value changed · ${lcsc}` : `${label} changed`,
          );
          done();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        input.value = value;
        input.classList.remove('invalid');
        done();
      }
    });
    input.addEventListener('input', () => input.classList.remove('invalid'));
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.append(input);
    tr.append(el('th', '', label), td);
    table.append(tr);
  }
  const p = part !== undefined ? project?.parts.find((x) => x.name === part) : undefined;
  if (p) {
    // A part without its own LCSC number uses its component's (from the library): shown as a hint.
    const fallback = libraryLcsc(p);
    const lcsc = table.querySelector<HTMLInputElement>('input[data-field="lcsc"]');
    if (lcsc && fallback) {
      lcsc.placeholder = `${fallback} (component's)`;
      lcsc.title = `Empty uses the component's LCSC part number, ${fallback}`;
    }
    // The package: any variant of the part's component (the footprint follows on the board).
    const component = editor.index().components.get(p.component);
    if (component && component.variants.length > 1) {
      const sel = document.createElement('select');
      sel.dataset.field = 'variant';
      sel.setAttribute('aria-label', 'Variant');
      for (const v of component.variants) {
        sel.append(new Option(`${v.name || "''"} — ${v.footprint ? componentName(v.footprint) : 'no footprint'}`, v.name));
      }
      sel.value = p.variant;
      sel.title = 'The package: the board footprint changes with it';
      sel.addEventListener('change', () => {
        const err = ed.setVariant(p.name, sel.value);
        if (err) {
          sel.value = p.variant;
          flash(err);
        } else {
          const lcsc = ed.lcscNote;
          flash(`${p.name} is now ${sel.value || "''"}${lcsc ? ` · ${lcsc}` : ''}`);
        }
        canvas.focus({ preventScroll: true });
      });
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.append(sel);
      tr.append(el('th', '', 'Variant'), td);
      table.append(tr);
      covers.add('Variant');
    }
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.field = 'dnp';
    cb.checked = doNotPlace(p);
    cb.title = 'Leave this part out of the assembly files (to solder by hand, or not fit)';
    cb.addEventListener('change', () => {
      const err = ed.setDoNotPlace(p.name, cb.checked);
      flash(err ?? (cb.checked ? `${p.name} won't be placed by the assembler` : `${p.name} will be placed by the assembler`));
    });
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.append(cb);
    tr.append(el('th', '', 'Do not place'), td);
    table.append(tr);
    covers.add('DNP');
  }
  return { table, covers };
}

/** A part's LCSC part number from its component's variant and technology (the library's default). */
function libraryLcsc(p: O.Part): string {
  if (!project) return '';
  const index = new ProjectIndex(project);
  const v = index.variantOf(p)?.technologies?.[p.technology ?? '']?.LCSC;
  return typeof v === 'string' ? v : v?.value ?? '';
}

/**
 * A pour's settings, editable: net (moves the pour), layer, outline width, isolation, rank,
 * thermals, orphans and fill. Each change is one undo step.
 */
function pourFields(pour: O.PolygonShape, netName: string): { table: HTMLTableElement; covers: Set<string> } {
  const ed = editor!;
  const table = document.createElement('table');
  table.className = 'props fields';
  const covers = new Set(['Net', 'Layer', 'Points', 'Isolate', 'Width', 'Rank']);
  const row = (label: string, control: HTMLElement) => {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.append(control);
    tr.append(el('th', '', label), td);
    table.append(tr);
  };
  const done = (err: string | undefined, what: string, input?: HTMLElement) => {
    if (err) {
      input?.classList.add('invalid');
      flash(err);
    } else {
      flash(`${what} changed`);
      canvas.focus({ preventScroll: true });
    }
  };
  const text = (label: string, field: string, value: string, commit: (v: string) => string | undefined) => {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.dataset.field = field;
    input.spellcheck = false;
    input.setAttribute('aria-label', label);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (input.value === value) return canvas.focus({ preventScroll: true });
        done(commit(input.value), label, input);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        input.value = value;
        input.classList.remove('invalid');
        canvas.focus({ preventScroll: true });
      }
    });
    input.addEventListener('input', () => input.classList.remove('invalid'));
    row(label, input);
  };
  const mm = (v: string): number | undefined => {
    const t = v.trim();
    if (!t) return undefined;
    const n = Number(t.replace(/mm$/, ''));
    return Number.isFinite(n) ? n : NaN;
  };
  text('Net', 'net', netName, (v) => ed.setPourNet(pour, v));
  const layerSel = document.createElement('select');
  for (const l of project!.board?.layers.length ? project!.board.layers : ['copper.top', 'copper.bottom']) layerSel.append(new Option(l.replace('copper.', ''), l));
  layerSel.value = pour.layer;
  layerSel.addEventListener('change', () => done(ed.setPour(pour, { layer: layerSel.value }, 'Pour layer'), 'Layer'));
  row('Layer', layerSel);
  text('Width (mm)', 'width', String(pour.width), (v) => ed.setPour(pour, { width: mm(v) ?? NaN }, 'Pour width'));
  // The gap to other nets, the board edge and holes; empty goes back to the default (10 mil).
  text('Isolate (mm)', 'isolate', String(pourIsolate(pour)), (v) => ed.setPour(pour, { isolate: mm(v) }, 'Pour isolation'));
  text('Rank', 'rank', String(pour.rank ?? 1), (v) => ed.setPour(pour, { rank: v.trim() ? Number(v) : 1 }, 'Pour rank'));
  const fill = document.createElement('select');
  fill.append(new Option('solid', 'solid'), new Option('hatched (drawn solid)', 'hatch'));
  fill.value = pour.pour === 'hatch' ? 'hatch' : 'solid';
  fill.addEventListener('change', () => done(ed.setPour(pour, { hatch: fill.value === 'hatch' }, 'Pour fill'), 'Fill'));
  row('Fill', fill);
  const check = (label: string, on: boolean, patch: (v: boolean) => object) => {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = on;
    cb.addEventListener('change', () => done(ed.setPour(pour, patch(cb.checked), `Pour ${label.toLowerCase()}`), label));
    row(label, cb);
  };
  check('Thermals', pour.thermals !== false, (v) => ({ thermals: v }));
  check('Keep orphans', !!pour.orphans, (v) => ({ orphans: v }));
  // Corners, as typed points (the one last clicked is marked).
  const active = activeCorner?.pour === pour ? activeCorner.index : -1;
  pour.polygon.slice(0, 64).forEach((v, i) => {
    pointRow(table, `${i === active ? '▸ ' : ''}Corner ${i + 1} (mm)`, `corner${i}`, [v[0], v[1]], (p) => ed.movePourCorner(pour, i, p));
  });
  return { table, covers };
}

/**
 * Rows of inspector fields: text fields (Enter applies as one undo step, Esc restores) and
 * dropdowns (a change applies). A commit returns an error message, which marks the field.
 */
function fieldTable() {
  const table = document.createElement('table');
  table.className = 'props fields';
  const row = (label: string, control: HTMLElement) => {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.append(control);
    tr.append(el('th', '', label), td);
    table.append(tr);
  };
  const done = (err: string | undefined, what: string, input?: HTMLElement) => {
    if (err) {
      input?.classList.add('invalid');
      flash(err);
    } else {
      flash(`${what} changed`);
      canvas.focus({ preventScroll: true });
    }
  };
  const text = (label: string, field: string, value: string, commit: (v: string) => string | undefined) => {
    const input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.dataset.field = field;
    input.spellcheck = false;
    input.setAttribute('aria-label', label);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (input.value === value) return canvas.focus({ preventScroll: true });
        done(commit(input.value), label, input);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        input.value = value;
        input.classList.remove('invalid');
        canvas.focus({ preventScroll: true });
      }
    });
    input.addEventListener('input', () => input.classList.remove('invalid'));
    row(label, input);
  };
  /** Text that may have several lines: Enter applies, Shift+Enter starts a new line, Esc restores. */
  const area = (label: string, field: string, value: string, commit: (v: string) => string | undefined) => {
    const input = document.createElement('textarea');
    input.value = value;
    input.dataset.field = field;
    input.spellcheck = false;
    input.rows = Math.min(8, value.split('\n').length);
    input.title = 'Enter applies · Shift+Enter starts a new line';
    input.setAttribute('aria-label', label);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (input.value === value) return canvas.focus({ preventScroll: true });
        done(commit(input.value), label, input);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        input.value = value;
        input.classList.remove('invalid');
        canvas.focus({ preventScroll: true });
      }
    });
    input.addEventListener('input', () => {
      input.classList.remove('invalid');
      input.rows = Math.min(8, input.value.split('\n').length);
    });
    row(label, input);
  };
  const choice = (label: string, field: string, value: string, options: string[], commit: (v: string) => string | undefined) => {
    const sel = document.createElement('select');
    sel.dataset.field = field;
    sel.setAttribute('aria-label', label);
    for (const o of options) sel.append(new Option(o, o));
    sel.value = value;
    sel.addEventListener('change', () => done(commit(sel.value), label, sel));
    row(label, sel);
  };
  const check = (label: string, field: string, value: boolean, title: string, commit: (v: boolean) => string | undefined) => {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.field = field;
    cb.checked = value;
    cb.title = title;
    cb.setAttribute('aria-label', label);
    cb.addEventListener('change', () => done(commit(cb.checked), label, cb));
    row(label, cb);
  };
  return { table, text, area, choice, check };
}

/** A number typed in mm ("1.2" or "1.2 mm"); NaN when it isn't one. */
const mmValue = (v: string) => Number(v.trim().replace(/\s*mm$/, ''));

/** A library symbol's pin: name, electrical direction, drawing, position. */
function pinFields(symbol: O.Symbol, pin: O.Pin): { table: HTMLTableElement; covers: Set<string> } {
  const ed = editor!;
  const f = fieldTable();
  f.text('Name', 'name', pin.name, (v) => ed.renamePin(symbol, pin, v));
  f.choice('Direction', 'direction', pin.direction ?? 'io', ['io', 'in', 'out', 'oc', 'hiz', 'passive', 'power', 'supply', 'nc'],
    (v) => ed.setPin(pin, { direction: v as O.PinDirection }, 'Direction'));
  f.choice('Length', 'length', pin.length ?? 'long', ['long', 'middle', 'short', 'point'],
    (v) => ed.setPin(pin, { length: v === 'long' ? undefined : v as O.Pin['length'] }, 'Length'));
  f.choice('Function', 'function', pin.function ?? 'none', ['none', 'dot', 'clock', 'dotclock'],
    (v) => ed.setPin(pin, { function: v === 'none' ? undefined : v as O.Pin['function'] }, 'Function'));
  f.choice('Visible', 'visible', pin.visible ?? 'both', ['both', 'pin', 'pad', 'none'],
    (v) => ed.setPin(pin, { visible: v === 'both' ? undefined : v as O.Pin['visible'] }, 'Visible'));
  f.text('Swap level', 'swap', String(pin.swap ?? 0), (v) => ed.setPin(pin, { swap: Number(v) }, 'Swap level'));
  pointRow(f.table, 'Position (mm)', 'at', pin.at, (p) => {
    ed.moveTo([{ kind: 'pin', symbol, pin }], { x: pin.at[0], y: pin.at[1] }, { x: p[0], y: p[1] });
    return undefined;
  });
  return { table: f.table, covers: new Set(['Name', 'Direction', 'Length', 'Function', 'Visible', 'Swap level', 'Position']) };
}

/** A library footprint's pad: name, size or drill, shape, position, rotation. */
function padFields(footprint: O.Footprint, pad: O.Pad): { table: HTMLTableElement; covers: Set<string> } {
  const ed = editor!;
  const f = fieldTable();
  f.text('Name', 'name', pad.name, (v) => ed.renamePad(footprint, pad, v));
  if (pad.smd) {
    f.text('Size (mm)', 'size', fmtPt(pad.smd), (v) => {
      const p = parsePt(v);
      return p ? ed.setPad(pad, { smd: p }, 'Size') : 'Enter the size as width, height in mm';
    });
    f.text('Roundness (%)', 'roundness', String(pad.roundness ?? 0), (v) => ed.setPad(pad, { roundness: Number(v.replace(/%$/, '')) }, 'Roundness'));
  } else {
    f.text('Drill (mm)', 'drill', String(pad.drill ?? 0), (v) => ed.setPad(pad, { drill: mmValue(v) }, 'Drill'));
    // 0 (or empty): the diameter comes from the drill and the design rules.
    f.text('Diameter (mm)', 'diameter', pad.diameter ? String(pad.diameter) : 'auto',
      (v) => ed.setPad(pad, { diameter: /^\s*(auto)?\s*$/i.test(v) ? 0 : mmValue(v) }, 'Diameter'));
    f.choice('Shape', 'shape', pad.shape ?? 'round', ['round', 'square', 'octagon', 'long', 'offset'],
      (v) => ed.setPad(pad, { shape: v as O.Pad['shape'] | 'round' }, 'Shape'));
  }
  pointRow(f.table, 'Position (mm)', 'at', pad.at, (p) => {
    ed.moveTo([{ kind: 'pad', footprint, pad }], { x: pad.at[0], y: pad.at[1] }, { x: p[0], y: p[1] });
    return undefined;
  });
  f.text('Rotation (°)', 'rot', String(pad.rot ?? 0), (v) => ed.setPad(pad, { rot: Number(v.replace(/°$/, '')) }, 'Rotation'));
  return { table: f.table, covers: new Set(['Name', 'Type', 'Size', 'Roundness', 'Drill', 'Diameter', 'Shape', 'Position', 'Rotation']) };
}

const fmtPt = (p: O.Pt) => `${Math.round(p[0] * 1e4) / 1e4}, ${Math.round(p[1] * 1e4) / 1e4}`;

/** A point field: Enter applies (one undo step), Esc restores; an error marks the field. */
function pointRow(table: HTMLTableElement, label: string, field: string, value: O.Pt, commit: (p: O.Pt) => string | undefined): void {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = fmtPt(value);
  input.dataset.field = field;
  input.spellcheck = false;
  input.title = 'x, y in mm, or with a unit: 0.4in, 0.2in or 400mil, 200mil';
  input.setAttribute('aria-label', label);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (input.value === fmtPt(value)) return canvas.focus({ preventScroll: true });
      const p = parsePt(input.value);
      const err = p ? commit(p) : 'Enter the point as x, y in mm';
      if (err) {
        input.classList.add('invalid');
        flash(err);
      } else {
        flash(`${label.replace(/ \(mm\)$/, '')} moved to ${fmtXY(p![0], p![1])}`);
        canvas.focus({ preventScroll: true });
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      input.value = fmtPt(value);
      input.classList.remove('invalid');
      canvas.focus({ preventScroll: true });
    }
  });
  input.addEventListener('input', () => input.classList.remove('invalid'));
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  // The same point in inches, under the field.
  td.append(input, el('div', 'field-hint', `${fmtIn(value[0])}, ${fmtIn(value[1])} in`));
  tr.append(el('th', '', label), td);
  table.append(tr);
}

/** A drawing line's ends (e.g. a board outline edge), editable; ends of lines meeting one move with it. */
function lineFields(line: O.LineShape, container: O.Graphic[]): { table: HTMLTableElement; covers: Set<string> } {
  const ed = editor!;
  const table = document.createElement('table');
  table.className = 'props fields';
  ([0, 1] as const).forEach((end) => {
    pointRow(table, end === 0 ? 'Start (mm)' : 'End (mm)', end === 0 ? 'start' : 'end', line.line[end], (p) => {
      ed.setLineEnd(line, end, container, p);
      return undefined;
    });
  });
  const [[x1, y1], [x2, y2]] = line.line;
  const tr = document.createElement('tr');
  tr.append(el('th', '', 'Length'), el('td', '', `${Math.round(Math.hypot(x2 - x1, y2 - y1) * 1e4) / 1e4} mm`));
  table.append(tr);
  return { table, covers: new Set() };
}

/** Jump to a property field of the selection (N: name/net, V: value). */
function focusField(fields: string[]): void {
  for (const f of fields) {
    const input = inspector.querySelector<HTMLInputElement | HTMLTextAreaElement>(`input[data-field="${f}"], textarea[data-field="${f}"]`);
    if (input) {
      input.focus();
      input.select();
      return;
    }
  }
  flash(selection.size === 1 ? 'This object has no such property' : 'Select a single object first');
}

function el(tag: string, cls: string, text: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.textContent = text;
  return e;
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

/** Show a message above the canvas until closed: an error (red) or a notice (amber). */
function showError(msg: string, kind: 'error' | 'notice' = 'error'): void {
  $<HTMLSpanElement>('error-text').textContent = msg;
  errorBox.classList.toggle('notice', kind === 'notice');
  errorBox.hidden = false;
}

$<HTMLButtonElement>('error-close').addEventListener('click', () => hideError());

function hideError(): void {
  errorBox.hidden = true;
}

let flashTimer: number | undefined;
function flash(msg: string): void {
  statusMsg.textContent = msg;
  window.clearTimeout(flashTimer);
  if (msg) flashTimer = window.setTimeout(() => (statusMsg.textContent = ''), 4000);
}

// ---------------------------------------------------------------------------
// View

let renderQueued = false;
let dpr = 1;

function requestRender(): void {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    draw();
  });
}

function draw(): void {
  if (!index) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }
  render(ctx, vp, dpr, {
    index,
    layers: layerMap,
    visible: isVisible,
    selection: selection.items,
    hover: move || placing || wiring || routing || pouring || vias || drafting || placingText ? undefined : hover,
    ...(editHandles().length ? { handles: editHandles() } : {}),
    ...(wiring ? { sketch: { paths: [{ points: wiring.path, width: wiring.width, layer: 91 }], layer: 91, cursor: wiring.at, snapped: wiring.snapped } } : {}),
    ...(routing ? { sketch: routeSketch(routing) } : {}),
    ...(drafting ? { sketch: draftSketch(drafting) } : {}),
    ...(placingText ? { sketch: { paths: [], layer: layerNumber(textLayer().layer), cursor: { x: snap(cursor.x), y: snap(cursor.y) }, snapped: true } } : {}),
    ...(vias ? { sketch: { paths: [], vias: [{ at: vias.at, radius: vias.diameter / 2 }], layer: layerNumber(activeLayer ?? 'copper.top'), cursor: vias.at, snapped: vias.snapped || !!vias.over } } : {}),
    ...(pouring ? { sketch: { paths: [{ points: pouring.path, width: 0, layer: layerNumber(pouring.layer) }], layer: layerNumber(pouring.layer), cursor: pouring.at, snapped: pouring.closing || !!pouring.over } } : {}),
    ...(view === 'schematic' && ercShown.size ? { markers: ercMarkers() } : {}),
    ...(view === 'board' && (drcResult || routing?.conflicts.length)
      ? {
        markers: [
          ...(drcResult?.violations ?? []).filter((v) => drcShown.has(v.message)).map((v) => ({ at: { x: v.at[0], y: v.at[1] }, active: true })),
          ...(routing?.conflicts.slice(0, 1) ?? []).map((c) => ({ at: { x: c.at[0], y: c.at[1] }, active: true })),
        ],
      }
      : {}),
    ...(box ? { box: boxSelection(box) } : {}),
    ...(showBlocks && blocks.length ? { blocks } : {}),
    ...(editable() ? { grid: gridOf() } : {}),
  });
  statusZoom.textContent = `${vp.zoom < 10 ? vp.zoom.toFixed(2) : vp.zoom.toFixed(0)} px/mm`;
}

function resize(): void {
  const r = stage.getBoundingClientRect();
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  vp.resize(r.width, r.height);
  requestRender();
}

function fitView(): void {
  if (index) vp.fit(index.scene.bounds);
  requestRender();
}

function unionBounds(a: Bounds, b: Bounds): Bounds {
  return {
    minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY),
  };
}

function zoomToSelection(): void {
  if (!index || !selection.size) return;
  let b: Bounds | undefined;
  for (const id of selection.items) {
    const ob = index.ownerBounds.get(id);
    if (ob) b = b ? unionBounds(b, ob) : { ...ob };
  }
  if (!b) return;
  // Don't zoom in absurdly far on tiny objects.
  const minSpan = 10;
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const hw = Math.max(b.maxX - b.minX, minSpan) / 2;
  const hh = Math.max(b.maxY - b.minY, minSpan) / 2;
  vp.fit({ minX: cx - hw, minY: cy - hh, maxX: cx + hw, maxY: cy + hh }, 60);
  requestRender();
}

const round = (n: number) => Math.round(n * 1000) / 1000;

// ---------------------------------------------------------------------------
// Pointer interaction

// ---------------------------------------------------------------------------
// Adding parts

const PROJECT_SOURCE = 'project';

/** A library to place parts from: an Osprey library, or an Eagle one imported. */
const libraryFrom = (name: string, text: string): O.Library =>
  name.toLowerCase().endsWith('.ospreylib') ? readLibrary(text).library : importLibrary(name, parseEagle(text));

/** Libraries read from the user directory, by file name (cleared when it changes). */
const dirLibraries = new Map<string, O.Library>();

/**
 * The libraries to place parts from, by file name: the user directory's, and any opened this
 * session (Add part ▸ Open library…).
 */
function libraryNames(): string[] {
  const names = new Set([...userDir.list('libraries'), ...loadedLibraries.keys()]);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** The library a source key stands for (read on first use). */
async function librarySource(key: string): Promise<O.Library | undefined> {
  if (key === PROJECT_SOURCE) return project?.library;
  if (dirLibraries.has(key)) return dirLibraries.get(key);
  if (userDir.has('libraries', key)) {
    const lib = libraryFrom(key, await userDir.read('libraries', key));
    dirLibraries.set(key, lib);
    return lib;
  }
  return loadedLibraries.get(key);
}

function renderPartsSources(): void {
  const current = partsSource.value || PROJECT_SOURCE;
  partsSource.replaceChildren(new Option('This project', PROJECT_SOURCE));
  for (const name of libraryNames()) partsSource.append(new Option(name, name));
  partsSource.append(new Option('Open library…', 'open'));
  partsSource.value = [...partsSource.options].some((o) => o.value === current) ? current : PROJECT_SOURCE;
}

/** Renders start in order but loading a library is asynchronous: only the latest one draws. */
let partsRender = 0;

async function renderPartsPanel(): Promise<void> {
  if (partsSource.options.length === 0) renderPartsSources();
  const key = partsSource.value;
  const update = document.getElementById('parts-update') as HTMLButtonElement;
  update.disabled = key === PROJECT_SOURCE || !editor || !editable();
  update.title = key === PROJECT_SOURCE
    ? 'Choose a library to update this project from'
    : `Update this project's components, symbols and footprints from ${key}: the schematic and board follow (one undo step; ERC and DRC show what no longer fits)`;
  const token = ++partsRender;
  const lib = await librarySource(key);
  if (token !== partsRender) return;
  partsList.replaceChildren();
  if (!lib) return;
  const q = partsFilter.value.trim().toLowerCase();
  const items = lib.components
    .filter((c) => !c.id.endsWith('#footprint') && c.gates.length)
    .filter((c) => !q || componentName(c.id).toLowerCase().includes(q) || (c.description ?? '').toLowerCase().includes(q))
    .sort((a, b) => componentName(a.id).localeCompare(componentName(b.id)));
  const h = document.createElement('h3');
  h.textContent = `Components (${items.length})`;
  partsList.append(h);
  for (const c of items.slice(0, 300)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = componentName(c.id);
    btn.title = (c.description ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || c.id;
    if (chosen?.source === key && chosen.id === c.id) btn.className = 'active';
    btn.addEventListener('click', () => {
      chosen = { source: key, id: c.id };
      void renderPartsPanel();
    });
    btn.addEventListener('dblclick', () => void startPlacing());
    partsList.append(btn);
  }
  renderPartChoice(lib);
}

/** Variant and technology choices for the chosen component, and the Place button. */
function renderPartChoice(lib: O.Library): void {
  partsChoice.replaceChildren();
  const c = chosen && chosen.source === partsSource.value ? lib.components.find((x) => x.id === chosen!.id) : undefined;
  partsChoice.hidden = !c;
  if (!c) return;
  partsChoice.append(el('div', 'choice-title', componentName(c.id)));
  const desc = (c.description ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (desc) partsChoice.append(el('div', 'choice-desc', desc));
  const variant = document.createElement('select');
  variant.id = 'parts-variant';
  for (const v of c.variants) {
    variant.append(new Option(`${v.name || "''"} — ${v.footprint ? componentName(v.footprint) : 'no footprint'}`, v.name));
  }
  const tech = document.createElement('select');
  tech.id = 'parts-technology';
  const refreshTech = () => {
    const v = c.variants.find((x) => x.name === variant.value);
    const names = Object.keys(v?.technologies ?? { '': {} });
    tech.replaceChildren(...names.map((n) => new Option(n || "''", n)));
    techRow.hidden = names.length < 2;
  };
  variant.addEventListener('change', refreshTech);
  const row = (label: string, control: HTMLElement) => {
    const l = document.createElement('label');
    l.append(document.createTextNode(label), control);
    return l;
  };
  const techRow = row('Technology', tech);
  partsChoice.append(row('Variant', variant), techRow);
  refreshTech();
  const go = button('Place', () => void startPlacing());
  go.title = 'Place this part on the schematic (click to place each gate; R rotates, F mirrors, Esc stops)';
  partsChoice.append(go);
}

async function startPlacing(): Promise<void> {
  if (!editor || !project || view !== 'schematic' || !chosen) return;
  const lib = await librarySource(chosen.source);
  if (!lib) return;
  stopPlacing();
  stopWiring();
  if (move) commitMove();
  const variant = (document.getElementById('parts-variant') as HTMLSelectElement | null)?.value ?? '';
  const tech = (document.getElementById('parts-technology') as HTMLSelectElement | null)?.value ?? '';
  placing = editor.beginPlace(lib, chosen.id, variant, tech, Number(sheetSelect.value || 0), gridOf);
  if (!placing) return;
  placing.moveTo(cursor, false);
  selection.clear();
  canvas.classList.add('placing');
  canvas.focus({ preventScroll: true });
  if (placing.libraryNotes.length) flash(`Using the project's own copy of ${placing.libraryNotes.join(', ')}`);
  else flashPlacing();
  onEdited();
}

function flashPlacing(): void {
  const p = placing?.placing;
  if (p) flash(`Placing ${p.part}${p.gate ? ` gate ${p.gate}` : ''}: click to place · R rotates · F mirrors · Esc stops`);
}

function placeClick(): void {
  if (!placing) return;
  const done = placing.click();
  if (done) flash(`Added ${done}; placing the next one (Esc stops)`);
  else flashPlacing();
  onEdited();
}

/** Stop adding parts (a part with gates already placed is kept). */
function stopPlacing(announce = false): void {
  if (!placing) return;
  placing.cancel();
  placing = undefined;
  canvas.classList.remove('placing');
  if (announce) flash('Stopped adding parts');
  if (editor) onEdited();
}

partsSource.addEventListener('change', () => {
  if (partsSource.value === 'open') {
    void chooseFiles(lbrInput, 'Osprey or Eagle library').catch(fileError);
    partsSource.value = PROJECT_SOURCE;
  }
  chosen = undefined;
  void renderPartsPanel();
});
$('parts-update').addEventListener('click', () => void updateFromLibraryCmd());

/**
 * A project just opened takes what changed in the Osprey libraries (.ospreylib: the samples and
 * any opened this session; Eagle .lbr files aren't, an older import of a library shares its
 * ids), as one undo step that marks it changed. ERC and DRC show what no longer fits.
 */
async function updateOnOpen(ed: Editor): Promise<void> {
  const keys = new Set(libraryNames().filter((k) => k.toLowerCase().endsWith('.ospreylib')));
  const sources: { name: string; library: O.Library }[] = [];
  for (const key of [...keys].sort()) {
    const library = await librarySource(key);
    if (library) sources.push({ name: key.replace(/\.ospreylib$/i, ''), library });
  }
  // Another file may have been opened meanwhile.
  if (editor !== ed || !sources.length) return;
  const changed = ed.updateFromLibraries(sources);
  if (changed.length) flash(`Updated from ${sources.map((s) => s.name).join(', ')}: ${changed.map(componentName).join(', ')}. Ctrl+Z undoes; check ERC and DRC`);
}

/** Update the project from the library chosen in the Add part panel. */
async function updateFromLibraryCmd(): Promise<void> {
  const key = partsSource.value;
  if (!editor || !editable() || key === PROJECT_SOURCE) return;
  const lib = await librarySource(key);
  if (!lib) return;
  const name = key.replace(/\.(ospreylib|lbr)$/i, '');
  const changed = editor.updateFromLibrary(name, lib);
  flash(changed.length
    ? `Updated ${changed.length} item(s) from ${name}: ${changed.map(componentName).join(', ')}. Check ERC and DRC; Ctrl+Z undoes`
    : `This project already matches ${name}`);
}
partsFilter.addEventListener('input', () => void renderPartsPanel());
partsFilter.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    // Enter places the only (or chosen) match.
    const first = partsList.querySelector('button');
    if (!chosen && first) first.click();
    void startPlacing();
  } else if (e.key === 'Escape') {
    canvas.focus({ preventScroll: true });
  }
});
lbrInput.addEventListener('change', async () => {
  for (const f of [...(lbrInput.files ?? [])]) {
    try {
      loadedLibraries.set(f.name, libraryFrom(f.name, await f.text()));
    } catch (e) {
      showError(`Could not open ${f.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const last = lbrInput.files?.[lbrInput.files.length - 1]?.name;
  lbrInput.value = '';
  renderPartsSources();
  if (last) partsSource.value = last;
  void renderPartsPanel();
});

// ---------------------------------------------------------------------------
// Drawing wires

// ---------------------------------------------------------------------------
// The active copper layer (Route and Pour)

function boardCopper(): string[] {
  const stack = project?.board?.layers ?? [];
  return stack.length ? stack : ['copper.top', 'copper.bottom'];
}

function renderLayerSelect(): void {
  const stack = boardCopper();
  if ([...layerSelect.options].map((o) => o.value).join() !== stack.join()) {
    layerSelect.replaceChildren(...stack.map((l) => new Option(l.replace('copper.', ''), l)));
  }
  if (!activeLayer || !stack.includes(activeLayer)) activeLayer = stack[0];
  layerSelect.value = activeLayer!;
}

/** The other outer layer (what L switches to). */
function nextLayer(l: string | undefined): string {
  const stack = boardCopper();
  return l === stack[0] ? stack[stack.length - 1]! : stack[0]!;
}

/** Make `l` the active layer (and the layer of the route or pour being drawn). */
function setActiveLayer(l: string): void {
  if (routing) {
    const res = routing.switchLayer(false, l);
    if (res.blocked) flash(`No room for a via: ${res.blocked[0]!.message.replace(/^Would touch/, 'it would touch')} · Shift+L adds it anyway`);
    else flash(`Routing on ${res.layer.replace('copper.', '')}${routing.netName ? ' (via added)' : ''}`);
  } else if (pouring) {
    flash(`Pour on ${pouring.switchLayer(l).replace('copper.', '')}`);
  } else {
    activeLayer = l;
    flash(`Layer: ${l.replace('copper.', '')} (Route and Pour start here)`);
  }
  syncLayer();
  requestRender();
}

/** Take the layer the route or pour is on now as the active layer, and show it. */
function syncLayer(): void {
  if (routing) activeLayer = routing.currentLayer;
  else if (pouring) activeLayer = pouring.layer;
  if (activeLayer) layerSelect.value = activeLayer;
}

layerSelect.addEventListener('change', () => {
  setActiveLayer(layerSelect.value);
  canvas.focus({ preventScroll: true });
});

// ---------------------------------------------------------------------------
// Drawing pours

function startPouring(): void {
  if (!editor || !project?.board || view !== 'board') return;
  stopRouting();
  if (move) commitMove();
  stopVias();
  pouring = editor.beginPour(gridOf, lastPour.net, activeLayer);
  if (!pouring) return;
  pouring.moveTo(cursor, false, WIRE_SNAP_PX / vp.zoom);
  selection.clear();
  canvas.classList.add('wiring');
  pourBtn.classList.add('active');
  canvas.focus({ preventScroll: true });
  const on = pouring.net ? `on ${pouring.net}` : 'on a new net';
  flash(`Pour ${on}, ${pouring.layer.replace('copper.', '')}: click the corners (the first click on copper picks its net) · click the first corner or Enter closes · L layer · / angles · Esc stops`);
  onEdited();
}

function stopPouring(announce = false): void {
  if (!pouring) return;
  pouring.cancel();
  pouring = undefined;
  canvas.classList.remove('wiring');
  pourBtn.classList.remove('active');
  if (announce) flash('Stopped drawing pours');
  requestRender();
}

function pourClick(double: boolean): void {
  if (!pouring) return;
  queueMicrotask(syncLayer);
  const r = pouring.click();
  if (r === 'started') flash(`Pour on ${pouring.net ?? 'a new net'} (${pouring.layer.replace('copper.', '')}): click the corners; click the first corner, double-click or Enter closes`);
  if (r === 'close' || double) finishPour();
  requestRender();
}

/** Close the pour being drawn: add it, select it (its settings show in the inspector) and stop. */
function finishPour(): void {
  if (!pouring) return;
  const res = pouring.finish();
  if (!res) {
    flash('A pour needs at least three corners');
    requestRender();
    return;
  }
  lastPour = { net: res.net };
  stopPouring();
  reselect([res.pour]);
  flash(`Added a pour on ${res.net} (${res.pour.layer.replace('copper.', '')}); its settings are in the inspector`);
}

// ---------------------------------------------------------------------------
// Placing vias

function startVias(): void {
  if (!editor || !project?.board || view !== 'board') return;
  stopRouting();
  stopPouring();
  if (move) commitMove();
  vias = editor.beginVias(gridOf);
  if (!vias) return;
  vias.moveTo(cursor, false, WIRE_SNAP_PX / vp.zoom);
  selection.clear();
  canvas.classList.add('wiring');
  viaBtn.classList.add('active');
  canvas.focus({ preventScroll: true });
  flash(`Vias (${fmtDrill(vias.drill)} drill): click on a pad, trace or via to place one on its net, elsewhere on a new net (name it in the inspector) · Shift+click ignores clearance · Esc stops`);
  requestRender();
}

function stopVias(announce = false): void {
  if (!vias) return;
  vias = undefined;
  canvas.classList.remove('wiring');
  viaBtn.classList.remove('active');
  if (announce) flash('Stopped placing vias');
  requestRender();
}

const fmtDrill = (mm: number) => `${mm} mm (${(mm / 0.0254).toFixed(1)} mil)`;

function viaClick(force: boolean): void {
  if (!vias) return;
  const net = vias.net;
  const fresh = vias.newNet;
  const r = vias.click(force);
  if (r === 'placed') flash(`Via on ${fresh ? `a new net ${net}: select it to name it or connect it to a net` : net} (${fmtDrill(vias.drill)} drill)`);
  else if (r === 'exists') flash(`There's already a via of ${net} here`);
  else if (r === 'nonet') flash('Click on copper of a net to place a via there');
  else flash(`No room for a via of ${net}: ${vias.conflicts[0]!.message.replace(/^Would touch/, 'it would touch')} · Shift+click places it anyway`);
  requestRender();
}

// ---------------------------------------------------------------------------
// Routing traces

/**
 * A trace width picker: the standard sizes (mil, with mm), Other… to type one (mm or mil), and
 * optionally a default entry (picks undefined) or a "mixed" entry for several different widths.
 * `pick` returns an error message to show, or undefined.
 */
function widthPicker(current: number | undefined, opts: { defaultLabel?: string; mixed?: boolean }, pick: (mm: number | undefined) => string | undefined): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'width-picker';
  const sel = document.createElement('select');
  sel.setAttribute('aria-label', 'Trace width');
  sel.dataset.field = 'width';
  const input = document.createElement('input');
  input.type = 'text';
  input.hidden = true;
  input.size = 9;
  input.spellcheck = false;
  input.placeholder = '0.3 or 14mil';
  input.setAttribute('aria-label', 'Trace width (mm or mil)');
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  if (opts.mixed) sel.append(Object.assign(new Option('(mixed)', 'mixed'), { disabled: true }));
  if (opts.defaultLabel) sel.append(new Option(opts.defaultLabel, ''));
  const sizes = TRACE_WIDTHS_MIL.map(milToMm);
  if (current !== undefined && !sizes.some((w) => same(w, current))) sizes.push(current);
  sizes.sort((a, b) => a - b);
  for (const w of sizes) {
    const o = new Option(widthLabel(w), String(w));
    if (w < MIN_PRACTICAL_WIDTH) o.className = 'too-narrow';
    sel.append(o);
  }
  sel.append(new Option('Other…', 'other'));
  const shown = () => (opts.mixed ? 'mixed' : current === undefined ? '' : String(sizes.find((w) => same(w, current))));
  sel.value = shown();
  sel.classList.toggle('too-narrow', current !== undefined && current < MIN_PRACTICAL_WIDTH);
  const apply = (mm: number | undefined, control: HTMLElement) => {
    const err = pick(mm);
    if (err) {
      control.classList.add('invalid');
      flash(err);
      return false;
    }
    canvas.focus({ preventScroll: true });
    return true;
  };
  sel.addEventListener('change', () => {
    if (sel.value === 'other') {
      input.hidden = false;
      input.value = current !== undefined ? String(current) : '';
      input.focus();
      input.select();
      return;
    }
    input.hidden = true;
    if (!apply(sel.value === '' ? undefined : Number(sel.value), sel)) sel.value = shown();
  });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const mm = parseWidth(input.value);
      if (!Number.isFinite(mm)) {
        input.classList.add('invalid');
        flash('Enter a width in mm (0.3) or mil (12mil)');
        return;
      }
      apply(mm, input);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      input.hidden = true;
      sel.value = shown();
      canvas.focus({ preventScroll: true });
    }
  });
  input.addEventListener('input', () => input.classList.remove('invalid'));
  wrap.append(sel, input);
  return wrap;
}

/** The trace width chosen for routing (mm; kept while the project is open), else undefined for each net's default. */
let routeWidth: number | undefined;

/** Show the toolbar's width picker while routing, its default naming the net's width. */
function renderWidthField(): void {
  widthField.hidden = !routing;
  if (!routing) return widthSlot.replaceChildren();
  const r = routing;
  const net = r.netName;
  const fallback = traceWidth(project!, net ?? '');
  widthSlot.replaceChildren(widthPicker(routeWidth, { defaultLabel: `${net ? `${net}'s` : 'Net'} default (${widthLabel(fallback)})` }, (mm) => {
    routeWidth = mm;
    r.setWidth(mm);
    flash(`Routing with ${mm === undefined ? `the net's default width` : widthLabel(mm)}${mm !== undefined && mm < MIN_PRACTICAL_WIDTH ? ': narrower than 5 mil, beyond what JLCPCB reliably makes' : ''}`);
    requestRender();
    return undefined;
  }));
}

function startRouting(): void {
  if (!editor || !project?.board || view !== 'board') return;
  stopPouring();
  stopVias();
  queueMicrotask(syncLayer);
  if (move) commitMove();
  routing = editor.beginRoute(gridOf, activeLayer);
  if (!routing) return;
  routing.setWidth(routeWidth);
  renderWidthField();
  routing.moveTo(cursor, false, WIRE_SNAP_PX / vp.zoom);
  selection.clear();
  canvas.classList.add('wiring');
  wireBtn.classList.add('active');
  canvas.focus({ preventScroll: true });
  flash(`Route on ${routing.currentLayer.replace('copper.', '')}: click a pad, via or trace end to start · L changes layer · / flips the bend · Esc finishes`);
  onEdited();
}

/** Stop routing (a route in progress is dropped). */
function stopRouting(announce = false): void {
  if (!routing) return;
  routing.cancel();
  routing = undefined;
  renderWidthField();
  canvas.classList.remove('wiring');
  wireBtn.classList.remove('active');
  if (announce) flash('Stopped routing');
  requestRender();
}

/** The latest cursor position for the route, not yet applied (see applyRouteMove). */
let routeMove: { p: Point; alt: boolean } | undefined;

function applyRouteMove(): void {
  if (!routing || !routeMove) {
    routeMove = undefined;
    return;
  }
  const { p, alt } = routeMove;
  routeMove = undefined;
  const before = routing.conflicts[0]?.message;
  const viasBefore = routing.detourVias;
  routing.moveTo(p, alt, WIRE_SNAP_PX / vp.zoom);
  // Say what the leg runs into as soon as it does (and clear it when it no longer does), and
  // when it goes through vias to get round.
  const now = routing.conflicts[0]?.message;
  const vias = routing.detourVias;
  if (now !== before) flash(now ? `${now} · Shift+click places it anyway` : '');
  else if (vias !== viasBefore) flash(vias ? `Going round through ${vias} via${vias > 1 ? 's' : ''} (other layer)` : '');
  requestRender();
}

function routeClick(double: boolean, force: boolean): void {
  if (!routing) return;
  applyRouteMove();
  queueMicrotask(syncLayer);
  const forcing = force && routing.conflicts[0]?.message;
  const r = routing.click(force);
  if (forcing && (r === 'added' || r === 'finish')) flash(`Placed anyway (${forcing.replace(/^Would touch/, 'touches').replace(/^Too close to/, 'too close to')}); the DRC will list it`);
  if (r === 'blocked') flash(`${routing.conflicts[0]!.message} · Shift+click places it anyway`);
  else if (r === 'nothing') flash('Start a route on a pad, via or trace end of a net');
  else if (r === 'started') flash(`Routing ${routing.netName} on ${routing.currentLayer.replace('copper.', '')} · L changes layer · ends on copper of ${routing.netName}`);
  else if (r === 'finish' || (double && routing.netName)) finishRoute();
  // The width picker's default names the net once the route starts (and goes back after it).
  if (r === 'started') renderWidthField();
  requestRender();
}

function finishRoute(): void {
  if (!routing) return;
  const res = routing.finish();
  if (res) {
    const left = index ? airwiresLeft(res.net) : 0;
    flash(`Routed ${res.net}: ${res.traces} trace${res.traces === 1 ? '' : 's'}${res.vias ? `, ${res.vias} via${res.vias > 1 ? 's' : ''}` : ''}${left ? ` · ${left} airwire${left > 1 ? 's' : ''} left` : ' · fully routed'}`);
  }
  renderWidthField();
  requestRender();
}

/** Airwires still shown for a net. */
function airwiresLeft(net: string): number {
  let n = 0;
  for (const o of index!.scene.owners.values()) if (o.kind === 'airwire' && o.net === net) n++;
  return n;
}

function routeSketch(r: RouteSession) {
  const { paths, vias } = r.preview;
  const radius = (r.drill + 0.5) / 2;
  return {
    paths: paths.map((p) => ({ points: p.points, width: r.width, layer: layerNumber(p.layer), ...(p.blocked ? { color: '#ff4d4d' } : {}) })),
    vias: vias.map((at) => ({ at, radius })),
    layer: layerNumber(r.currentLayer),
    cursor: r.at,
    snapped: !!r.snappedTo,
  };
}

// ---------------------------------------------------------------------------
// Design rules and DRC

const DRC_KIND: Record<Violation['kind'], string> = { overlap: 'Short', clearance: 'Clearance', width: 'Width', drill: 'Drill', dimension: 'Edge', unrouted: 'Unrouted' };

function renderDrcPanel(): void {
  if (!project) return;
  const rules = designRules(project);
  drcName.textContent = rules.get('@name') ?? (rules.size ? 'unnamed' : "Eagle's defaults");
  drcLoad.replaceChildren(new Option('Load rules…', ''));
  for (const { key, name } of dirFiles('rules')) drcLoad.append(new Option(name, key));
  drcLoad.append(new Option('From a .dru file…', 'open'));
  drcList.replaceChildren();
  if (!drcResult) {
    drcSummary.className = 'drc-summary';
    drcSummary.textContent = 'Not checked yet.';
    return;
  }
  const n = drcResult.violations.length;
  drcSummary.className = `drc-summary ${n ? 'bad' : 'ok'}`;
  drcSummary.textContent = n ? `${n} problem${n > 1 ? 's' : ''}` : `✓ No problems (${drcResult.checked} copper items checked)`;
  for (const v of drcResult.violations.slice(0, 500)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.append(el('span', 'drc-kind', DRC_KIND[v.kind]), document.createTextNode(v.message.replace(/^Short: /, '')));
    b.title = v.message;
    if (drcShown.has(v.message)) b.className = 'active';
    b.addEventListener('click', () => toggleViolation(v));
    drcList.append(b);
  }
}

function runDrc(): void {
  if (!project?.board) return;
  if (move) commitMove();
  drcResult = drc(project);
  drcShown.clear();
  renderDrcPanel();
  const n = drcResult.violations.length;
  flash(n ? `DRC: ${n} problem${n > 1 ? 's' : ''} (choose one in the list to mark it on the board)` : 'DRC: no problems');
  requestRender();
}

/** Mark a problem on the board (and select what is involved), or unmark it if it was marked. The view stays put. */
function toggleViolation(v: Violation): void {
  if (drcShown.delete(v.message)) {
    renderDrcPanel();
    requestRender();
    return;
  }
  drcShown.add(v.message);
  reselect(v.objects);
  renderDrcPanel();
  flash(v.message);
  requestRender();
}

async function loadRules(name: string, text: string): Promise<void> {
  if (!editor) return;
  try {
    const err = editor.loadRules(name.replace(/\.dru$/i, ''), parseDru(text));
    if (err) return showError(err);
  } catch (e) {
    return showError(`Could not read ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
  runDrc();
  flash(`Loaded design rules ${name} · ${drcResult?.violations.length ? `${drcResult.violations.length} problem(s)` : 'no problems'}`);
}

$('drc-run').addEventListener('click', runDrc);

/** Route the easy part of the board, then check it. */
function autorouteCmd(): void {
  if (!editor || !editable() || view !== 'board' || !project?.board) return;
  if (move) commitMove();
  const r = editor.autoroute({ groundViasUnder: placePrefs().groundViasUnder });
  runDrc();
  const left = r.left.length;
  flash(`Autorouted ${r.routed} connection${r.routed === 1 ? '' : 's'}${r.groundVias ? `, ${r.groundVias} ground via${r.groundVias === 1 ? '' : 's'}` : ''}${r.pours.length ? `, pours: ${r.pours.join(', ')}` : ''}; ${left ? `${left} left to route by hand` : 'nothing left'}. Ctrl+Z undoes`);
}

/** Move part names and values that sit on something to a clear spot. */
function arrangeLabelsCmd(): void {
  if (!editor || !editable() || view !== 'board' || !project?.board) return;
  if (move) commitMove();
  const r = editor.arrangeLabels();
  const crowded = r.crowded.length ? `; no clear spot for ${r.crowded.join(', ')}` : '';
  flash(r.moved.length ? `Moved ${r.moved.length} label${r.moved.length === 1 ? '' : 's'}${crowded}. Ctrl+Z undoes` : `Labels are all clear${crowded}`);
}
drcLoad.addEventListener('change', async () => {
  const v = drcLoad.value;
  drcLoad.value = '';
  if (v === 'open') void chooseFiles(druInput, 'Eagle design rules').catch(fileError);
  else if (v) await loadRulesFrom(v);
});
druInput.addEventListener('change', async () => {
  const file = druInput.files?.[0];
  druInput.value = '';
  if (!file) return;
  const text = await file.text();
  await loadRules(file.name, text);
  if (await keepInUserDir('rules', file.name, text)) {
    flash(`${statusMsg.textContent} · ${file.name} kept in the user directory's rules/`);
    renderDrcPanel();
  }
});

/** Load design rules by source key: "dir:<name>" from the user directory, or a sample's path. */
async function loadRulesFrom(key: string): Promise<void> {
  const name = key.split(/[/:]/).pop()!;
  try {
    await loadRules(name, await readSource('rules', key));
  } catch (e) {
    showError(`Could not read ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ---------------------------------------------------------------------------
// Electrical rule check (schematic)

const ERC_KIND: Record<ErcProblem['kind'], string> = {
  unconnected: 'Unconnected', single: 'One pin', conflict: 'Conflict', undriven: 'Undriven', nc: 'Not-connect',
  supply: 'Supply', unwired: 'Unwired', touching: 'Touching', board: 'Board', library: 'Library', drafting: 'Drafting',
};

function renderErcPanel(): void {
  ercList.replaceChildren();
  if (!ercResult) {
    ercSummary.className = 'drc-summary';
    ercSummary.textContent = 'Not checked yet.';
    return;
  }
  const open = ercResult.problems.filter((p) => !p.approved);
  const approved = ercResult.problems.filter((p) => p.approved);
  const errors = open.filter((p) => p.severity === 'error').length;
  const warnings = open.length - errors;
  const count = (n: number, what: string) => `${n} ${what}${n > 1 ? 's' : ''}`;
  ercSummary.className = `drc-summary ${open.length ? 'bad' : 'ok'}`;
  ercSummary.textContent = open.length
    ? [errors ? count(errors, 'error') : '', warnings ? count(warnings, 'warning') : ''].filter(Boolean).join(', ')
    : `✓ No problems${approved.length ? ` (${approved.length} approved)` : ` (${ercResult.pins} pins, ${ercResult.nets} nets checked)`}`;
  const row = (p: ErcProblem) => {
    const div = document.createElement('div');
    div.className = 'erc-row';
    const b = document.createElement('button');
    b.type = 'button';
    b.append(el('span', p.severity === 'warning' ? 'drc-kind warning' : 'drc-kind', ERC_KIND[p.kind]), document.createTextNode(p.message));
    b.title = `${p.severity === 'error' ? 'Error' : 'Warning'}${p.approved ? ' (approved)' : ''}: ${p.message}`;
    if (ercShown.has(p.message)) b.className = 'active';
    b.addEventListener('click', () => toggleErcProblem(p));
    div.append(b);
    if (editor) {
      const a = document.createElement('button');
      a.type = 'button';
      a.className = 'erc-approve';
      a.textContent = p.approved ? 'Unapprove' : 'Approve';
      a.title = p.approved ? 'Report this problem again' : 'Accept this as it is: it is saved with the project and no longer reported';
      a.addEventListener('click', () => {
        editor?.approve([ercKey(p)], !p.approved);
        flash(`${p.approved ? 'Unapproved' : 'Approved'}: ${p.message}`);
      });
      div.append(a);
    }
    return div;
  };
  for (const p of open.slice(0, 500)) ercList.append(row(p));
  if (approved.length) {
    const details = document.createElement('details');
    details.className = 'erc-approved';
    details.open = ercApprovedOpen;
    details.addEventListener('toggle', () => (ercApprovedOpen = details.open));
    const summary = document.createElement('summary');
    summary.textContent = `Approved (${approved.length})`;
    details.append(summary, ...approved.slice(0, 500).map(row));
    ercList.append(details);
  }
}

/** Whether the list of approved problems is open. */
let ercApprovedOpen = false;

function runErc(): void {
  if (!project?.schematic) return;
  if (move) commitMove();
  ercResult = erc(project);
  ercShown.clear();
  renderErcPanel();
  const n = ercResult.problems.filter((p) => !p.approved).length;
  flash(n ? `ERC: ${n} problem${n > 1 ? 's' : ''} (choose one in the list to mark it on the sheet)` : 'ERC: no problems');
  requestRender();
}

/** Mark a problem on its sheet (showing that sheet) and select what is involved, or unmark it. */
function toggleErcProblem(p: ErcProblem): void {
  if (ercShown.delete(p.message)) {
    renderErcPanel();
    requestRender();
    return;
  }
  ercShown.add(p.message);
  const sheet = project?.schematic?.sheets.findIndex((s) => s.id === p.sheet) ?? -1;
  if (sheet >= 0 && String(sheet) !== (sheetSelect.value || '0')) {
    sheetSelect.value = String(sheet);
    rebuildScene({ fit: true, keepSelection: false });
  }
  reselect(p.objects);
  renderErcPanel();
  flash(p.message);
  requestRender();
}

/** Markers for the problems chosen in the list that are on the sheet shown. */
function ercMarkers(): { at: Point; active: boolean }[] {
  const sheet = project?.schematic?.sheets[Number(sheetSelect.value || 0)]?.id;
  return (ercResult?.problems ?? [])
    .filter((p) => ercShown.has(p.message) && p.at && p.sheet === sheet)
    .map((p) => ({ at: { x: p.at![0], y: p.at![1] }, active: true }));
}

$('erc-run').addEventListener('click', runErc);
/**
 * Panels marked data-collapsible fold to their heading: a click on the heading (not on its
 * buttons, which stay usable) toggles it, and the choice is remembered in this browser.
 */
for (const section of document.querySelectorAll<HTMLElement>('section[data-collapsible]')) {
  const h2 = section.querySelector('h2');
  if (!h2) continue;
  const key = `osprey.collapsed.${section.id}`;
  const caret = el('span', 'collapse-caret', '');
  h2.prepend(caret);
  h2.classList.add('collapsible');
  const set = (collapsed: boolean) => {
    section.classList.toggle('collapsed', collapsed);
    caret.textContent = collapsed ? '▸' : '▾';
    h2.title = collapsed ? 'Show this panel' : 'Fold this panel to its heading';
  };
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(key);
  } catch {
    /* storage unavailable: start open */
  }
  set(stored === '1');
  h2.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.panel-actions')) return;
    const collapsed = !section.classList.contains('collapsed');
    set(collapsed);
    try {
      localStorage.setItem(key, collapsed ? '1' : '0');
    } catch {
      /* not remembered */
    }
  });
}

$('blocks-suggest').addEventListener('click', suggestBlocksCmd);
$('blocks-place').addEventListener('click', placeBlocksCmd);
$('lcsc-assign').addEventListener('click', assignLcscCmd);

// ---------------------------------------------------------------------------
// Library items and drawing in them

/** Show a library item (and remember it as an object, to follow renames). */
function showLibraryItem(kind: LibraryItemKind, id: string): void {
  stopDrafting();
  copyPreview = undefined;
  const lib = library?.lib;
  if (!lib) return;
  const list: { id: string }[] = kind === 'symbol' ? lib.symbols : kind === 'footprint' ? lib.footprints : lib.components;
  libraryObject = list.find((x) => x.id === id);
  libraryItem = libraryObject ? { kind, id } : undefined;
  libraryVariant = undefined;
  if (libraryItem && libraryTab !== kind) {
    libraryTab = kind;
    // A filter for the other kind would likely hide the item.
    libraryFilter.value = '';
  }
  renderLibraryList();
  renderCopyPanel();
  renderDrawTools();
  rebuildScene({ fit: true, keepSelection: false });
}

/** After an edit: the item shown keeps showing under its new id, or (undone away) the first item does. */
function followLibraryItem(): void {
  const lib = library?.lib;
  if (!lib || !libraryItem) {
    // While copying, the list shows the source: choose an item to show once done.
    if (lib && !libraryItem && !copySource) setupLibrary();
    renderDrawTools();
    return;
  }
  const list: { id: string }[] = libraryItem.kind === 'symbol' ? lib.symbols : libraryItem.kind === 'footprint' ? lib.footprints : lib.components;
  if (libraryObject && list.includes(libraryObject)) libraryItem = { kind: libraryItem.kind, id: libraryObject.id };
  else {
    stopDrafting();
    setupLibrary();
  }
  renderLibraryList();
  renderDrawTools();
}

/** The component shown in the library view, if a component is shown. */
function shownComponent(): O.Component | undefined {
  if (view !== 'library' || libraryItem?.kind !== 'component') return undefined;
  return library?.lib.components.find((c) => c.id === libraryItem!.id);
}

/** The variant shown: the one chosen, while it still exists, else the first. */
function shownVariant(): O.Variant | undefined {
  const c = shownComponent();
  if (!c) return undefined;
  return libraryVariant && c.variants.includes(libraryVariant) ? libraryVariant : c.variants[0];
}

/** A row of a select and a button, for adding things. */
function addRow(options: [string, string][], label: string, title: string, run: (value: string) => void): HTMLElement {
  const row = document.createElement('div');
  row.className = 'insp-row';
  const sel = document.createElement('select');
  sel.setAttribute('aria-label', title);
  for (const [value, text] of options) sel.append(new Option(text, value));
  const b = button(label, () => run(sel.value));
  b.title = title;
  b.disabled = !options.length;
  row.append(sel, b);
  return row;
}

/** A component's settings, gates, variants and the pin-to-pad map of the variant shown. */
function componentFields(c: O.Component): HTMLElement[] {
  const ed = editor!;
  const lib = library!.lib;
  const out: HTMLElement[] = [];
  const f = fieldTable();
  f.text('Prefix', 'prefix', c.prefix ?? '', (v) => ed.setComponent(c, { prefix: v }, 'Prefix'));
  f.choice('Value', 'user-value', c.userValue ? 'typed' : 'name', ['typed', 'name'],
    (v) => ed.setComponent(c, { userValue: v === 'typed' }, 'Value'));
  f.text('Description', 'description', c.description ?? '', (v) => ed.setComponent(c, { description: v }, 'Description'));
  out.push(f.table);

  // Gates: the symbols a part of this component is drawn with.
  out.push(el('p', 'insp-h', `Gates (${c.gates.length})`));
  if (c.gates.length) {
    const p = document.createElement('p');
    p.className = 'links';
    c.gates.forEach((g, i) => p.append(...(i ? [el('span', 'sep', ' · ')] : []), el('span', 'sep', `${g.name}: `), itemLink('symbol', g.symbol)));
    out.push(p);
  }
  const symbols = [...lib.symbols].sort((a, b) => a.id.localeCompare(b.id)).map((s): [string, string] => [s.id, componentName(s.id)]);
  out.push(addRow(symbols, 'Add gate', 'Add a gate showing this symbol', (id) => {
    const sym = lib.symbols.find((s) => s.id === id);
    if (!sym) return;
    const gate = ed.addGate(c, sym);
    flash(`Added gate ${gate.name} (${componentName(sym.id)}): drag it into place; click it to rename`);
    fitView();
  }));
  if (!symbols.length) out.push(el('p', 'pin-map-note', 'Add a symbol to the library first (+ Symbol).'));

  // Variants: package options, each with a footprint and its pin-to-pad map.
  const v = shownVariant();
  out.push(el('p', 'insp-h', `Variant${c.variants.length > 1 ? ` (${c.variants.length})` : ''}`));
  const pick = document.createElement('div');
  pick.className = 'insp-row';
  const sel = document.createElement('select');
  sel.dataset.field = 'variant';
  sel.setAttribute('aria-label', 'Variant shown');
  c.variants.forEach((x, i) => sel.append(new Option(`${x.name || "'' (no name)"}${x.footprint ? ` · ${componentName(x.footprint)}` : ''}`, String(i))));
  sel.value = String(v ? c.variants.indexOf(v) : 0);
  sel.addEventListener('change', () => {
    libraryVariant = c.variants[Number(sel.value)];
    rebuildScene({ fit: false, keepSelection: true });
  });
  const addV = button('+ Variant', () => {
    let name = 'V2';
    for (let n = 2; c.variants.some((x) => x.name === name); n++) name = `V${n + 1}`;
    const err = ed.addVariant(c, name, v?.footprint);
    if (err) return flash(err);
    libraryVariant = c.variants.find((x) => x.name === name);
    rebuildScene({ fit: false, keepSelection: true });
    flash(`Added variant ${name}: rename it and choose its footprint`);
  });
  addV.title = 'Add a variant (another package for this component)';
  const delV = button('Delete', () => {
    if (!v) return;
    const err = ed.deleteVariant(c, v);
    flash(err ?? `Deleted variant ${v.name || "''"}`);
  });
  delV.title = 'Delete the variant shown';
  delV.disabled = c.variants.length <= 1;
  pick.append(sel, addV, delV);
  out.push(pick);
  if (!v) return out;

  const vf = fieldTable();
  vf.text('Name', 'variant-name', v.name, (x) => ed.renameVariant(c, v, x));
  const footprints = [...lib.footprints].sort((a, b) => a.id.localeCompare(b.id)).map((x) => x.id);
  vf.choice('Footprint', 'footprint', v.footprint ?? '', ['', ...footprints],
    (x) => ed.setVariantFootprint(v, x || undefined));
  // The dropdown shows names, not ids.
  for (const o of vf.table.querySelectorAll<HTMLOptionElement>('select[data-field="footprint"] option')) o.text = o.value ? componentName(o.value) : '(none: symbol only)';
  out.push(vf.table);
  if (v.footprint && lib.footprints.some((x) => x.id === v.footprint)) out.push(linkLine('Open footprint', [itemLink('footprint', v.footprint)]));
  // The LCSC part number its parts get, unless they have their own: only for a component whose
  // value is its name (a chip is the same part each time; a resistor's number depends on its value).
  if (v.footprint && c.userValue) {
    out.push(el('p', 'pin-map-note', 'LCSC part numbers go on each part (the value is typed per part, and the number follows it).'));
  } else if (v.footprint) {
    const lf = fieldTable();
    const techs = Object.keys(v.technologies ?? { '': {} });
    for (const tech of techs) {
      const cur = v.technologies?.[tech]?.LCSC;
      lf.text(techs.length > 1 ? `LCSC part (${tech || "''"})` : 'LCSC part', `lcsc:${tech}`, typeof cur === 'string' ? cur : cur?.value ?? '',
        (x) => ed.setVariantLcsc(c, v, tech, x));
    }
    out.push(lf.table);
  }

  // The pin-to-pad map: each gate's pins, and the pads they connect to.
  const fp = v.footprint ? lib.footprints.find((x) => x.id === v.footprint) : undefined;
  if (!fp) {
    out.push(el('p', 'pin-map-note', 'Without a footprint, parts of this variant are on the schematic only (e.g. a supply symbol).'));
    return out;
  }
  const keys = c.gates.flatMap((g) => (lib.symbols.find((s) => s.id === g.symbol)?.pins ?? []).map((p) => `${g.name}.${p.name}`));
  const used = new Set(Object.values(v.pads).flat());
  const connected = keys.filter((k) => v.pads[k]?.length).length;
  const free = fp.pads.filter((p) => !used.has(p.name)).map((p) => p.name);
  out.push(el('p', 'insp-h', 'Pins → pads'));
  out.push(el('p', 'pin-map-note', `${connected} of ${keys.length} pins connected${free.length ? ` · free pads: ${free.join(', ')}` : ' · every pad used'}`));
  const auto = button('Connect the rest', () => {
    const n = ed.autoConnect(c, v);
    flash(n ? `Connected ${n} pin${n > 1 ? 's' : ''} (same names first, then in order)` : 'No unconnected pin has a free pad');
  });
  auto.title = 'Connect each unconnected pin to a free pad: the pad of the same name, else the next one in order';
  auto.disabled = connected === keys.length || !free.length;
  out.push(auto);
  const map = fieldTable();
  map.table.classList.add('pin-map');
  for (const key of keys) {
    map.text(key, `pads:${key}`, (v.pads[key] ?? []).join(', '), (x) => ed.connectPin(v, key, x.split(/[\s,]+/)));
  }
  out.push(map.table);
  return out;
}

/** A component's gate: name, add level, swap level, position. */
function gateFields(c: O.Component, gate: O.Gate): { table: HTMLTableElement; covers: Set<string> } {
  const ed = editor!;
  const f = fieldTable();
  f.text('Name', 'name', gate.name, (v) => ed.renameGate(c, gate, v));
  f.choice('Add level', 'add-level', gate.addLevel ?? 'next', ['next', 'must', 'can', 'always', 'request'],
    (v) => ed.setGate(gate, { addLevel: v as O.Gate['addLevel'] | 'next' }, 'Add level'));
  f.text('Swap level', 'swap', String(gate.swap ?? 0), (v) => ed.setGate(gate, { swap: Number(v) }, 'Swap level'));
  pointRow(f.table, 'Position (mm)', 'at', gate.at, (p) => {
    ed.moveTo([{ kind: 'libgate', component: c, gate }], { x: gate.at[0], y: gate.at[1] }, { x: p[0], y: p[1] });
    return undefined;
  });
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.append(itemLink('symbol', gate.symbol));
  tr.append(el('th', '', 'Symbol'), td);
  f.table.append(tr);
  return { table: f.table, covers: new Set(['Gate', 'Symbol', 'Add level', 'Swap level', 'Position']) };
}

/** The library's name, and the name of the item shown: editable when nothing is selected. */
function libraryNameFields(file: O.LibraryFile): HTMLTableElement {
  const ed = editor!;
  const f = fieldTable();
  f.text('Library', 'library-name', file.name, (v) => ed.renameLibrary(file, v));
  const item = libraryItem && libraryObject ? { kind: libraryItem.kind, obj: libraryObject as O.Symbol | O.Footprint | O.Component } : undefined;
  if (item) {
    const label = item.kind[0]!.toUpperCase() + item.kind.slice(1);
    f.text(label, 'item-name', componentName(item.obj.id), (v) => ed.renameLibraryItem(item.kind, item.obj, v));
    if (item.kind === 'footprint') {
      // JLCPCB's zero orientation for the package, where it differs (their assembly preview shows it).
      const fp = item.obj as O.Footprint;
      f.text('JLCPCB rotation (°)', 'jlcpcb-rotation', String(fp.jlcpcbRotation ?? 0), (v) => ed.setJlcpcbRotation(fp, v));
    }
  }
  return f.table;
}

type DraftTool = 'pin' | 'pad' | 'smd' | 'line' | 'rect' | 'circle' | 'text';

/** Drawing in a library item: the tool, the points clicked so far, and the snapped cursor. */
let drafting: { tool: DraftTool; points: Point[]; at: Point } | undefined;

/** Line width, layers and text size for what is drawn in a symbol or footprint. */
const DRAFT_STYLE = {
  symbol: { layer: 'symbols', width: 0.254, textLayer: 'names', textSize: 1.778 },
  footprint: { layer: 'silk.top', width: 0.127, textLayer: 'names.top', textSize: 1.27 },
} as const;

const TOOLS: Record<'symbol' | 'footprint', DraftTool[]> = {
  symbol: ['pin', 'line', 'rect', 'circle', 'text'],
  footprint: ['pad', 'smd', 'line', 'rect', 'circle', 'text'],
};

/** The symbol or footprint being edited, if one is shown. */
function draftTarget(): { kind: 'symbol'; item: O.Symbol } | { kind: 'footprint'; item: O.Footprint } | undefined {
  if (view !== 'library' || !library || !libraryItem || !editor) return undefined;
  if (libraryItem.kind === 'symbol') {
    const item = library.lib.symbols.find((s) => s.id === libraryItem!.id);
    return item ? { kind: 'symbol', item } : undefined;
  }
  if (libraryItem.kind === 'footprint') {
    const item = library.lib.footprints.find((s) => s.id === libraryItem!.id);
    return item ? { kind: 'footprint', item } : undefined;
  }
  return undefined;
}

function renderDrawTools(): void {
  const t = draftTarget();
  drawTools.hidden = !t;
  for (const b of drawTools.querySelectorAll<HTMLButtonElement>('button')) {
    b.hidden = !t || !TOOLS[t.kind].includes(b.dataset.tool as DraftTool);
    b.classList.toggle('active', drafting?.tool === b.dataset.tool);
  }
}

const DRAFT_HINT: Record<DraftTool, string> = {
  pin: 'Pins: click to place each · R/F on a selected pin turns it · Esc stops',
  pad: 'Pads: click to place each · Esc stops',
  smd: 'SMD pads: click to place each · Esc stops',
  line: 'Lines: click the corners · double-click, Enter or Esc ends · Esc again stops',
  rect: 'Rectangles: click one corner, then the other · Esc stops',
  circle: 'Circles: click the centre, then a point on the circle · Esc stops',
  text: 'Text: click to place, then type it in the inspector · Esc stops',
};

function startDrafting(tool: DraftTool): void {
  const t = draftTarget();
  if (!t || !TOOLS[t.kind].includes(tool)) return;
  if (move) commitMove();
  drafting = { tool, points: [], at: { x: snap(cursor.x), y: snap(cursor.y) } };
  canvas.classList.add('wiring');
  renderDrawTools();
  canvas.focus({ preventScroll: true });
  flash(DRAFT_HINT[tool]);
  requestRender();
}

function stopDrafting(announce = false): void {
  if (!drafting) return;
  drafting = undefined;
  canvas.classList.remove('wiring');
  renderDrawTools();
  if (announce) flash('Stopped drawing');
  requestRender();
}

/** End the line being drawn (or drop the first corner of a rectangle or circle). */
function endDraftShape(): void {
  if (!drafting) return;
  drafting.points = [];
  requestRender();
}

const pt = (p: Point): O.Pt => [Math.round(p.x * 1e6) / 1e6, Math.round(p.y * 1e6) / 1e6];

function draftClick(double: boolean): void {
  const t = draftTarget();
  if (!drafting || !t || !editor) return;
  const ed = editor;
  const at = drafting.at;
  const style = DRAFT_STYLE[t.kind];
  let added: object | undefined;
  switch (drafting.tool) {
    case 'pin':
      if (t.kind === 'symbol') added = ed.addPin(t.item, pt(at));
      break;
    case 'pad':
    case 'smd':
      if (t.kind === 'footprint') added = ed.addPad(t.item, pt(at), drafting.tool === 'smd');
      break;
    case 'text': {
      const g: O.TextShape = { text: t.kind === 'symbol' ? '>NAME' : '>NAME', at: pt(at), size: style.textSize, layer: style.textLayer };
      ed.addGraphic(t.item.graphics, g, 'Add text');
      added = g;
      break;
    }
    case 'line': {
      const last = drafting.points[drafting.points.length - 1];
      if (double || (last && Math.hypot(last.x - at.x, last.y - at.y) < 1e-9)) {
        // A double click (or a click on the last corner) ends the line.
        drafting.points = [];
        break;
      }
      if (last) {
        const g: O.LineShape = { line: [pt(last), pt(at)], width: style.width, layer: style.layer };
        ed.addGraphic(t.item.graphics, g, 'Add line');
      }
      drafting.points.push(at);
      break;
    }
    case 'rect': {
      const first = drafting.points[0];
      if (!first) {
        drafting.points = [at];
        break;
      }
      drafting.points = [];
      if (Math.abs(first.x - at.x) < 1e-9 || Math.abs(first.y - at.y) < 1e-9) return flash('A rectangle needs a width and a height');
      const g: O.RectShape = { rect: [pt({ x: Math.min(first.x, at.x), y: Math.min(first.y, at.y) }), pt({ x: Math.max(first.x, at.x), y: Math.max(first.y, at.y) })], layer: style.layer };
      ed.addGraphic(t.item.graphics, g, 'Add rectangle');
      added = g;
      break;
    }
    case 'circle': {
      const c = drafting.points[0];
      if (!c) {
        drafting.points = [at];
        break;
      }
      drafting.points = [];
      const r = Math.hypot(at.x - c.x, at.y - c.y);
      if (r < 1e-9) return flash('Click a point on the circle, away from its centre');
      const g: O.CircleShape = { circle: pt(c), radius: Math.round(r * 1e6) / 1e6, width: style.width, layer: style.layer };
      ed.addGraphic(t.item.graphics, g, 'Add circle');
      added = g;
      break;
    }
  }
  // Show what was just added in the inspector (lines are many small pieces: not each one).
  if (added) reselect([added]);
  requestRender();
}

/** The shape being drawn, for the renderer. */
function draftSketch(d: NonNullable<typeof drafting>) {
  const t = draftTarget();
  const style = t ? DRAFT_STYLE[t.kind] : DRAFT_STYLE.symbol;
  const layer = layerNumber(d.tool === 'text' ? style.textLayer : style.layer);
  const first = d.points[0];
  const at = d.at;
  let points: Point[] = [];
  if (first && d.tool === 'line') points = [d.points[d.points.length - 1]!, at];
  else if (first && d.tool === 'rect') points = [first, { x: at.x, y: first.y }, at, { x: first.x, y: at.y }, first];
  else if (first && d.tool === 'circle') {
    const r = Math.hypot(at.x - first.x, at.y - first.y);
    points = Array.from({ length: 49 }, (_, i) => ({ x: first.x + r * Math.cos((i / 48) * 2 * Math.PI), y: first.y + r * Math.sin((i / 48) * 2 * Math.PI) }));
  }
  return { paths: points.length ? [{ points, width: style.width, layer }] : [], layer, cursor: at, snapped: true };
}

/** A library graphic's layer, line width, radius, text and size, and where it is. */
function graphicFields(target: Extract<Target, { kind: 'drawing' }>): { table: HTMLTableElement; covers: Set<string> } | undefined {
  const ed = editor!;
  const g = target.graphic;
  const t = draftTarget();
  const board = view === 'board';
  if (!t && view === 'library') return undefined;
  const f = fieldTable();
  const covers = new Set(['Layer']);
  if ('text' in g) {
    f.area('Text', 'text', g.text, (v) => ed.setGraphic(g, { text: v }, 'Change text'));
    f.text('Size (mm)', 'size', String(g.size), (v) => ed.setGraphic(g, { size: mmValue(v) }, 'Text size'));
    // The stroke width: the size times the ratio (manufacturers want silkscreen strokes of about 0.15 mm or more).
    f.text('Ratio (%)', 'ratio', String(g.ratio ?? 8), (v) => ed.setGraphic(g, { ratio: Number(v.replace(/%$/, '')) }, 'Text ratio'));
    f.text('Rotation (°)', 'rot', String(g.rot ?? 0), (v) => ed.setGraphic(g, { rot: Number(v.replace(/°$/, '')) }, 'Text rotation'));
    // Without spin, text at 180° or 270° is flipped to read upright (as Eagle draws it).
    if (board) f.check('Spin', 'spin', !!g.spin, 'Show the text at its rotation all four ways round, not flipped to read upright', (v) => ed.setGraphic(g, { spin: v }, 'Text spin'));
  }
  if ('layer' in g) {
    const layers = board
      ? BOARD_TEXT_LAYERS
      : view === 'schematic'
        ? SCHEMATIC_TEXT_LAYERS
        : t!.kind === 'symbol'
        ? ['symbols', 'names', 'values', 'pins', 'info', 'guide']
        : ['silk.top', 'names.top', 'values.top', 'document', 'keepout.top', 'restrict.top', 'restrict.vias', 'mask.top', 'paste.top', 'copper.top', 'fab.top', 'milling', 'reference'];
    const current = String(g.layer);
    // On the board, text on a bottom layer reads mirrored (from below), as Eagle does.
    f.choice('Layer', 'layer', current, layers.includes(current) ? layers : [current, ...layers],
      (v) => ed.setGraphic(g, { layer: v, ...(board && 'text' in g ? { mirror: v.endsWith('.bottom') } : {}) }, 'Change layer'));
  }
  if ('width' in g && !('polygon' in g)) f.text('Width (mm)', 'width', String(g.width), (v) => ed.setGraphic(g, { width: mmValue(v) }, 'Line width'));
  if ('circle' in g) f.text('Radius (mm)', 'radius', String(g.radius), (v) => ed.setGraphic(g, { radius: mmValue(v) }, 'Circle radius'));
  // Where it is: a line's ends (meeting ends follow), a text's or circle's position.
  if ('line' in g) {
    ([0, 1] as const).forEach((end) => pointRow(f.table, end === 0 ? 'Start (mm)' : 'End (mm)', end === 0 ? 'start' : 'end', g.line[end], (p) => {
      ed.setLineEnd(g, end, target.container, p);
      return undefined;
    }));
  }
  const at = 'text' in g ? g.at : 'circle' in g ? g.circle : undefined;
  if (at) {
    pointRow(f.table, 'circle' in g ? 'Centre (mm)' : 'Position (mm)', 'at', at, (p) => {
      ed.moveTo([target], { x: at[0], y: at[1] }, { x: p[0], y: p[1] });
      return undefined;
    });
  }
  return { table: f.table, covers };
}

// ---------------------------------------------------------------------------
// Text on the board and on schematic sheets

/**
 * Layers board text can go on. Not copper yet: the design-rule check doesn't look at text, so
 * copper text could short a trace unnoticed.
 */
const BOARD_TEXT_LAYERS = ['silk.top', 'silk.bottom', 'document', 'fab.top', 'fab.bottom'];

/** Layers schematic text can go on: notes usually on info (Eagle's 97). */
const SCHEMATIC_TEXT_LAYERS = ['info', 'names', 'values', 'symbols', 'nets', 'busses', 'guide'];

/** Placing a text: the next click puts it there. */
let placingText = false;

/**
 * Where new text goes: on a sheet, the info layer; on the board, the top silkscreen, or the
 * bottom one (mirrored) when working on the bottom layer.
 */
function textLayer(): { layer: string; mirror: boolean } {
  if (view === 'schematic') return { layer: 'info', mirror: false };
  const bottom = activeLayer === 'copper.bottom';
  return { layer: bottom ? 'silk.bottom' : 'silk.top', mirror: bottom };
}

/** Where new text is added: the sheet shown, or the board's drawing. */
function textContainer(): O.Graphic[] | undefined {
  if (view === 'schematic') return project?.schematic?.sheets[Number(sheetSelect.value || 0)]?.drawing;
  if (view === 'board') return project?.board?.drawing;
  return undefined;
}

function startText(): void {
  if (!editor || !textContainer()) return;
  stopRouting();
  stopPouring();
  stopVias();
  stopWiring();
  stopPlacing();
  if (move) commitMove();
  placingText = true;
  canvas.classList.add('wiring');
  textBtn.classList.add('active');
  canvas.focus({ preventScroll: true });
  flash(`Text on ${textLayer().layer.replace('.', ' ')}: click where it goes, then type it · Esc cancels`);
  requestRender();
}

function stopText(announce = false): void {
  if (!placingText) return;
  placingText = false;
  canvas.classList.remove('wiring');
  textBtn.classList.remove('active');
  if (announce) flash('Stopped adding text');
  requestRender();
}

/**
 * Put a text at the cursor (on the grid) and select it, with its text field ready to type into.
 * On the board: 1.27 mm at 15%, strokes of 0.19 mm, which board houses print reliably. On a
 * sheet: 1.778 mm (Eagle's usual 70 mil) at the default ratio.
 */
function placeText(): void {
  const container = textContainer();
  if (!editor || !container) return;
  const { layer, mirror } = textLayer();
  const at: O.Pt = [Math.round(snap(cursor.x) * 1e6) / 1e6, Math.round(snap(cursor.y) * 1e6) / 1e6];
  const g: O.TextShape = view === 'board'
    ? { text: 'TEXT', at, size: 1.27, ratio: 15, layer, ...(mirror ? { mirror: true } : {}) }
    : { text: 'TEXT', at, size: 1.778, layer };
  editor.addGraphic(container, g, 'Add text');
  stopText();
  reselect([g]);
  focusField(['text']);
  flash('Type the text (Shift+Enter starts a new line), then Enter · Esc keeps TEXT');
}

// ---------------------------------------------------------------------------
// Pour corner handles

/** The pour, when one pour alone is selected on the board (and nothing else is going on). */
function selectedPour(): O.PolygonShape | undefined {
  if (view !== 'board' || !editor || move || routing || pouring || vias || selection.size !== 1) return undefined;
  const t = selectedOwners()[0]?.target;
  return t?.kind === 'pour' ? t.pour : undefined;
}

/** Handles of the selected pour: its corners, and the middle of each edge. */
function pourHandles(): NonNullable<Parameters<typeof render>[3]['handles']> {
  const pour = cornerDrag?.pour ?? selectedPour();
  if (!pour) return [];
  const pts = pour.polygon;
  const active = activeCorner?.pour === pour ? activeCorner.index : -1;
  return [
    ...pts.map((q, i) => ({ at: { x: q[0], y: q[1] }, kind: 'corner' as const, active: i === active })),
    ...pts.map((_, i) => {
      const [x, y] = edgeMiddle(pts, i);
      return { at: { x, y }, kind: 'middle' as const, active: false };
    }),
  ];
}

/** The drawing line, when one line alone is selected in the board or schematic (and nothing else is going on). */
function selectedLine(): { line: O.LineShape; container: O.Graphic[] } | undefined {
  if (!editable() || move || routing || pouring || vias || wiring || placing || selection.size !== 1) return undefined;
  const t = selectedOwners()[0]?.target;
  return t?.kind === 'drawing' && 'line' in t.graphic ? { line: t.graphic, container: t.container } : undefined;
}

/** Handles of the selected pour, or the ends of the selected drawing line. */
function editHandles(): NonNullable<Parameters<typeof render>[3]['handles']> {
  const line = lineDrag?.line ?? selectedLine()?.line;
  if (!line) return pourHandles();
  return line.line.map((q, i) => ({ at: { x: q[0], y: q[1] }, kind: 'corner' as const, active: i === lineDrag?.end }));
}

/** The end of the selected drawing line under a screen point, if any. */
function lineEndAt(p: Point): { line: O.LineShape; container: O.Graphic[]; end: 0 | 1 } | undefined {
  const sel = selectedLine();
  if (!sel) return undefined;
  const end = sel.line.line.findIndex((q) => {
    const s = vp.toScreen(q[0], q[1]);
    return Math.hypot(s.x - p.x, s.y - p.y) <= 7;
  });
  return end >= 0 ? { ...sel, end: end as 0 | 1 } : undefined;
}

/** The handle under a screen point (corners first), if any. */
function handleAt(p: Point): { pour: O.PolygonShape; index: number; kind: 'corner' | 'middle' } | undefined {
  const pour = selectedPour();
  if (!pour) return undefined;
  const near = (x: number, y: number) => {
    const s = vp.toScreen(x, y);
    return Math.hypot(s.x - p.x, s.y - p.y) <= 7;
  };
  const corner = pour.polygon.findIndex((q) => near(q[0], q[1]));
  if (corner >= 0) return { pour, index: corner, kind: 'corner' };
  const middle = pour.polygon.findIndex((_, i) => {
    const [x, y] = edgeMiddle(pour.polygon, i);
    return near(x, y);
  });
  return middle >= 0 ? { pour, index: middle, kind: 'middle' } : undefined;
}

/** Wire ends snap to pins and wire ends within this many pixels. */
const WIRE_SNAP_PX = 8;

function startWiring(): void {
  if (!editor || !project || view !== 'schematic') return;
  stopPlacing();
  stopRouting();
  if (move) commitMove();
  wiring = editor.beginWire(Number(sheetSelect.value || 0), gridOf);
  if (!wiring) return;
  wiring.moveTo(cursor, false, WIRE_SNAP_PX / vp.zoom);
  selection.clear();
  canvas.classList.add('wiring');
  wireBtn.classList.add('active');
  canvas.focus({ preventScroll: true });
  flash('Wire: click to start · click adds a corner · ends on a pin or wire · double click or Esc finishes · / flips the bend');
  onEdited();
}

/** Stop drawing wires (a wire in progress is dropped). */
function stopWiring(announce = false): void {
  if (!wiring) return;
  wiring.cancel();
  wiring = undefined;
  canvas.classList.remove('wiring');
  wireBtn.classList.remove('active');
  if (announce) flash('Stopped drawing wires');
  requestRender();
}

async function wireClick(double: boolean): Promise<void> {
  if (!wiring) return;
  const r = wiring.click();
  if (r === 'finish' || (double && wiring.path.length > 1)) await finishWire();
  requestRender();
}

/** Add the wire drawn so far; asks which name to keep when equally named nets meet. */
async function finishWire(name?: string): Promise<void> {
  if (!wiring) return;
  const res = wiring.finish(name);
  if (!res) {
    requestRender();
    return;
  }
  if ('choose' in res) {
    const pick = await chooseNetName(res.choose);
    if (pick) await finishWire(pick);
    else flash('Wire not added: choose a name to join the nets, or keep drawing');
    return;
  }
  flash(res.joined.length ? `Joined ${res.joined.join(', ')} into ${res.net}` : `Wire on ${res.net}`);
}

/** Renaming the net of one object that shares it: the whole net, just this object, or cancel. */
function askRenameScope(question: string, allLabel: string, oneLabel: string): Promise<'all' | 'one' | undefined> {
  return new Promise((resolve) => {
    let pick: 'all' | 'one' | undefined;
    const dlg = document.createElement('dialog');
    dlg.className = 'choose-net';
    dlg.append(el('p', '', question));
    const row = el('div', 'choose-net-buttons', '');
    const choice = (label: string, value: 'all' | 'one') =>
      button(label, () => {
        pick = value;
        dlg.close();
      });
    row.append(choice(allLabel, 'all'), choice(oneLabel, 'one'));
    const cancel = button('Cancel', () => dlg.close());
    cancel.className = 'secondary';
    row.append(cancel);
    dlg.append(row);
    dlg.addEventListener('close', () => {
      resolve(pick);
      dlg.remove();
    });
    document.body.append(dlg);
    dlg.showModal();
    (row.querySelector('button') as HTMLButtonElement | null)?.focus();
  });
}

/** Ask which net name survives a join (undefined if cancelled). */
function chooseNetName(names: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'choose-net';
    dlg.append(el('p', '', 'This wire joins nets that each have a name. Which name should the joined net keep?'));
    const row = el('div', 'choose-net-buttons', '');
    for (const n of names) {
      row.append(button(n, () => {
        resolve(n);
        dlg.close();
      }));
    }
    const cancel = button('Cancel', () => dlg.close());
    cancel.className = 'secondary';
    row.append(cancel);
    dlg.append(row);
    dlg.addEventListener('close', () => {
      resolve(undefined);
      dlg.remove();
      canvas.focus({ preventScroll: true });
    });
    document.body.append(dlg);
    dlg.showModal();
    (row.querySelector('button') as HTMLButtonElement | null)?.focus();
  });
}

const DRAG_THRESHOLD = 4;
const PICK_TOLERANCE_PX = 4;

let pointer:
  | { id: number; x: number; y: number; mode: 'pending' | 'box' | 'pan'; mods: SelectMode; onSelected: boolean }
  | undefined;
let spaceDown = false;

function localPoint(e: PointerEvent | WheelEvent | MouseEvent): Point {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function modeFor(e: PointerEvent | MouseEvent): SelectMode {
  return e.ctrlKey || e.metaKey ? 'toggle' : e.shiftKey ? 'add' : 'replace';
}

function boxSelection(b: NonNullable<typeof box>): { rect: Bounds; crossing: boolean } {
  const a = vp.toWorld(b.start.x, b.start.y);
  const c = vp.toWorld(b.end.x, b.end.y);
  return {
    rect: { minX: Math.min(a.x, c.x), minY: Math.min(a.y, c.y), maxX: Math.max(a.x, c.x), maxY: Math.max(a.y, c.y) },
    // CAD convention: dragging right-to-left selects anything the box crosses.
    crossing: b.end.x < b.start.x,
  };
}

const pickAt = (p: Point) => (index ? pick(index, vp.toWorld(p.x, p.y), PICK_TOLERANCE_PX / vp.zoom, isVisible) : undefined);

/**
 * Whether a left press is the second of a double click. Pointer events don't count clicks
 * (Chrome sets `detail` to 0 on them), so presses close together in time and place count.
 */
let lastPress: { t: number; x: number; y: number } | undefined;
function isDoubleClick(e: PointerEvent, p: Point): boolean {
  if (e.button !== 0) return false;
  const double = e.detail >= 2 || (!!lastPress && e.timeStamp - lastPress.t < DOUBLE_CLICK_MS && Math.hypot(p.x - lastPress.x, p.y - lastPress.y) < DOUBLE_CLICK_PX);
  // A third press starts afresh rather than counting as another double click.
  lastPress = double ? undefined : { t: e.timeStamp, x: p.x, y: p.y };
  return double;
}
const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_PX = 5;

canvas.addEventListener('pointerdown', (e) => {
  const p = localPoint(e);
  const double = isDoubleClick(e, p);
  canvas.setPointerCapture(e.pointerId);
  // preventDefault stops the browser from moving focus, so take it explicitly:
  // otherwise keyboard shortcuts would keep going to the last-used dropdown or checkbox.
  e.preventDefault();
  canvas.focus({ preventScroll: true });

  // A part shown from the copy source is only looked at: no selecting or dragging it.
  if (copyPreview && e.button === 0 && !spaceDown) return;

  // Adding board text: left click places it (then type it), right click cancels.
  if (placingText && e.button !== 1 && !spaceDown) {
    if (e.button === 0) placeText();
    else if (e.button === 2) stopText(true);
    return;
  }

  // Drawing in a library: left click places or adds a point (double click ends a line), right click ends or stops.
  if (drafting && e.button !== 1 && !spaceDown) {
    if (e.button === 0) draftClick(double);
    else if (e.button === 2) {
      if (drafting.points.length) endDraftShape();
      else stopDrafting(true);
    }
    return;
  }

  // Adding parts: left click places the gate, right click stops.
  if (placing && e.button !== 1 && !spaceDown) {
    if (e.button === 0) placeClick();
    else if (e.button === 2) stopPlacing(true);
    return;
  }

  // Drawing wires: left click adds a leg (double click finishes), right click finishes or stops.
  if (wiring && e.button !== 1 && !spaceDown) {
    if (e.button === 0) void wireClick(double);
    else if (e.button === 2) {
      if (wiring.drawing) void finishWire();
      else stopWiring(true);
    }
    return;
  }

  // Placing vias: left click places one (Shift: even if it breaks clearance), right click stops.
  if (vias && e.button !== 1 && !spaceDown) {
    if (e.button === 0) viaClick(e.shiftKey);
    else if (e.button === 2) stopVias(true);
    return;
  }

  // Drawing a pour: left click adds a corner (double click closes), right click closes or stops.
  if (pouring && e.button !== 1 && !spaceDown) {
    if (e.button === 0) pourClick(double);
    else if (e.button === 2) {
      if (pouring.drawing) finishPour();
      else stopPouring(true);
    }
    return;
  }

  // Routing: left click adds a leg (double click finishes), right click finishes or stops.
  if (routing && e.button !== 1 && !spaceDown) {
    if (e.button === 0) routeClick(double, e.shiftKey);
    else if (e.button === 2) {
      if (routing.netName) finishRoute();
      else stopRouting(true);
    }
    return;
  }

  // A keyboard-started move ends with a click: left places, right cancels.
  if (move && !move.drag) {
    if (e.button === 0) commitMove();
    else if (e.button === 2) cancelMove();
    return;
  }

  // A selected drawing line's ends: drag one to stretch the line (meeting ends move with it).
  if (e.button === 0 && !spaceDown && !move && editor && project) {
    const h = lineEndAt(p);
    if (h) {
      lineDrag = editor.dragLineEnd(h.line, h.end, h.container, gridOf);
      if (view === 'board') freezePours(project, true);
      requestRender();
      return;
    }
  }

  // A selected pour's handles: drag a corner, or an edge's middle to add a corner.
  if (e.button === 0 && !spaceDown && !move) {
    const h = handleAt(p);
    if (h && editor && project) {
      cornerDrag = editor.dragCorner(h.pour, h.index, h.kind === 'middle', gridOf);
      if (h.kind === 'corner') activeCorner = { pour: h.pour, index: h.index };
      freezePours(project, true);
      requestRender();
      return;
    }
  }

  const pan = e.button === 1 || e.button === 2 || (e.button === 0 && spaceDown);
  if (pan) {
    pointer = { id: e.pointerId, x: p.x, y: p.y, mode: 'pan', mods: 'replace', onSelected: false };
    canvas.classList.add('panning');
    return;
  }
  if (e.button !== 0) return;

  // Pressing on an object selects it (without modifiers) so it can be dragged straight away.
  const mods = modeFor(e);
  const hit = pickAt(p);
  if (hit && mods === 'replace' && !selection.has(hit)) selection.select([hit], 'replace');
  pointer = { id: e.pointerId, x: p.x, y: p.y, mode: 'pending', mods, onSelected: !!hit && selection.has(hit) };
});

canvas.addEventListener('pointermove', (e) => {
  const p = localPoint(e);
  const w = vp.toWorld(p.x, p.y);
  cursor = w;
  statusPos.textContent = `x ${w.x.toFixed(3)}  y ${w.y.toFixed(3)} mm   (${fmtIn(w.x)}, ${fmtIn(w.y)} in)`;

  if (move) {
    updateMove(w, e.altKey);
    return;
  }
  if (placingText && !(pointer?.mode === 'pan')) {
    requestRender();
    return;
  }
  if (drafting && !(pointer?.mode === 'pan')) {
    drafting.at = { x: snap(w.x, e.altKey), y: snap(w.y, e.altKey) };
    requestRender();
    return;
  }
  if (cornerDrag) {
    cornerDrag.moveTo(w, e.altKey);
    onEdited();
    return;
  }
  if (lineDrag) {
    lineDrag.moveTo(w, e.altKey);
    onEdited();
    return;
  }
  if (pouring && !(pointer?.mode === 'pan')) {
    pouring.moveTo(w, e.altKey, WIRE_SNAP_PX / vp.zoom);
    requestRender();
    return;
  }
  if (vias && !(pointer?.mode === 'pan')) {
    vias.moveTo(w, e.altKey, WIRE_SNAP_PX / vp.zoom);
    requestRender();
    return;
  }
  if (routing && !(pointer?.mode === 'pan')) {
    // Searching for a detour can take a while: at most one update per frame, for the latest point.
    const scheduled = !!routeMove;
    routeMove = { p: w, alt: e.altKey };
    if (!scheduled) requestAnimationFrame(applyRouteMove);
    return;
  }
  if (wiring && !(pointer?.mode === 'pan')) {
    wiring.moveTo(w, e.altKey, WIRE_SNAP_PX / vp.zoom);
    requestRender();
    return;
  }
  if (placing && !(pointer?.mode === 'pan')) {
    placing.moveTo(w, e.altKey);
    onEdited();
    return;
  }

  if (pointer && pointer.id === e.pointerId) {
    if (pointer.mode === 'pan') {
      vp.panBy(p.x - pointer.x, p.y - pointer.y);
      pointer.x = p.x;
      pointer.y = p.y;
      requestRender();
      return;
    }
    if (pointer.mode === 'pending' && Math.hypot(p.x - pointer.x, p.y - pointer.y) > DRAG_THRESHOLD) {
      if (pointer.onSelected && pointer.mods === 'replace' && editable()) {
        // Drag on a selected object: move the selection.
        const start = vp.toWorld(pointer.x, pointer.y);
        pointer = undefined;
        beginMove(start, true);
        updateMove(w, e.altKey);
        return;
      }
      pointer.mode = 'box';
      box = { start: { x: pointer.x, y: pointer.y }, end: p };
    }
    if (pointer.mode === 'box' && box) {
      box.end = p;
      requestRender();
      return;
    }
  }

  if (!index) return;
  const h = pickAt(p);
  if (h !== hover) {
    hover = h;
    canvas.title = h ? (index.scene.owners.get(h)?.label ?? '') : '';
    canvas.classList.toggle('can-drag', !!h && selection.has(h) && editable());
    requestRender();
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (move?.drag) {
    commitMove();
    return;
  }
  if (cornerDrag) {
    const d = cornerDrag;
    cornerDrag = undefined;
    if (project) freezePours(project, false);
    if (d.commit()) {
      activeCorner = { pour: d.pour, index: d.corner };
      flash(d.adding ? 'Corner added (Del removes it)' : 'Corner moved');
    } else if (!d.adding) {
      flash('Corner selected: drag to move it, Del removes it');
    }
    onEdited();
    return;
  }
  if (lineDrag) {
    const d = lineDrag;
    lineDrag = undefined;
    if (project) freezePours(project, false);
    if (d.commit()) flash(d.joined ? 'Corner moved (the lines meeting there moved with it)' : 'Line end moved');
    onEdited();
    return;
  }
  if (!pointer || pointer.id !== e.pointerId) return;
  const p = localPoint(e);
  const mode = pointer.mods;
  if (pointer.mode === 'pending' && index) {
    const hit = pickAt(p);
    if (hit) selection.select([hit], mode);
    else if (mode === 'replace') selection.clear();
  } else if (pointer.mode === 'box' && box && index) {
    const { rect, crossing } = boxSelection(box);
    selection.select(pickBox(index, rect, crossing, isVisible), mode === 'replace' ? 'replace' : 'add');
  }
  pointer = undefined;
  box = undefined;
  canvas.classList.remove('panning');
  requestRender();
});

canvas.addEventListener('pointercancel', () => {
  if (move?.drag) cancelMove();
  pointer = undefined;
  box = undefined;
  canvas.classList.remove('panning');
  requestRender();
});

canvas.addEventListener('pointerleave', () => {
  if (hover) {
    hover = undefined;
    requestRender();
  }
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const p = localPoint(e);
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    vp.zoomAt(p.x, p.y, Math.exp(-delta * 0.0015));
    requestRender();
  },
  { passive: false },
);

// ---------------------------------------------------------------------------
// Keyboard

/** Is the user typing into a text field (where keys must not trigger commands)? */
function isTextEntry(t: EventTarget | null): boolean {
  if (t instanceof HTMLTextAreaElement) return true;
  if (t instanceof HTMLElement && t.isContentEditable) return true;
  return t instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'file'].includes(t.type);
}

window.addEventListener('keydown', (e) => {
  if (isTextEntry(e.target)) return;
  // A modal dialog (e.g. choosing a net name) handles its own keys.
  if (document.querySelector('dialog[open]')) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  // A focused dropdown keeps plain keys for type-ahead; shortcuts with Ctrl still apply.
  if (e.target instanceof HTMLSelectElement && !ctrl) return;

  // Keys that belong to the tool running now come first; then the command list.
  if (ctrl || e.altKey) {
    // (no tool keys use Ctrl or Alt)
  } else if (e.key === ' ') {
    spaceDown = true;
    e.preventDefault();
    return;
  } else if (e.key === 'Escape' && placingText) {
    stopText(true);
    return;
  } else if (e.key === 'Escape' && placeJob) {
    cancelPlacing();
    return;
  } else if (e.key === 'Escape' && drafting) {
    if (drafting.points.length) endDraftShape();
    else stopDrafting(true);
    return;
  } else if (e.key === 'Enter' && drafting) {
    e.preventDefault();
    endDraftShape();
    return;
  } else if (e.key === 'Escape' && vias) {
    stopVias(true);
    return;
  } else if (e.key === 'Escape' && pouring) {
    if (pouring.drawing) {
      pouring.cancel();
      flash('Pour cancelled (click to start again, Esc stops)');
      requestRender();
    } else stopPouring(true);
    return;
  } else if (e.key === 'Enter' && pouring) {
    e.preventDefault();
    finishPour();
    return;
  } else if (key === 'l' && pouring) {
    flash(`Pour on ${pouring.switchLayer().replace('copper.', '')}`);
    syncLayer();
    requestRender();
    return;
  } else if (e.key === '/' && pouring) {
    e.preventDefault();
    pouring.freeAngle = !pouring.freeAngle;
    flash(pouring.freeAngle ? 'Edges at any angle (/ for 45°)' : 'Edges at 45° (/ for any angle)');
    requestRender();
    return;
  } else if (e.key === 'Escape') {
    if (routing?.netName) finishRoute();
    else if (routing) stopRouting(true);
    else if (wiring?.drawing) void finishWire();
    else if (wiring) stopWiring(true);
    else if (placing) stopPlacing(true);
    else if (move) cancelMove();
    else selection.clear();
    return;
  } else if (key === 'l' && routing) {
    applyRouteMove();
    const res = routing.switchLayer(e.shiftKey);
    if (res.blocked) flash(`No room for a via: ${res.blocked[0]!.message.replace(/^Would touch/, 'it would touch')} · Shift+L adds it anyway`);
    else flash(`Routing on ${res.layer.replace('copper.', '')}${routing.netName ? ' (via added)' : ''}`);
    syncLayer();
    requestRender();
    return;
  } else if (e.key === '/' && (wiring || routing)) {
    e.preventDefault();
    (wiring ?? routing)!.flipBend();
    requestRender();
    return;
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && activeCorner && selectedPour() === activeCorner.pour && editor) {
    e.preventDefault();
    const err = editor.removePourCorner(activeCorner.pour, activeCorner.index);
    flash(err ?? 'Corner removed');
    if (!err) activeCorner = undefined;
    return;
  }
  const command = commands.match(e);
  if (!command) return;
  e.preventDefault();
  void command.run?.();
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ') spaceDown = false;
});

window.addEventListener('beforeunload', (e) => {
  if (editor?.history.dirty) e.preventDefault();
});

selection.onChange(() => {
  if (activeCorner && selectedPour() !== activeCorner.pour) activeCorner = undefined;
  renderInspector();
  requestRender();
});

// ---------------------------------------------------------------------------
// The user directory (libraries/, rules/, cam/), recent files and Preferences

/** File ▸ Open from user directory: a library there, saved back in place. */
async function openFromUserDir(name: string, ask = true): Promise<void> {
  if (ask && !confirmDiscard()) return;
  try {
    const handle = await userDir.fileHandle('libraries', name);
    const text = await (await handle.getFile()).text();
    // An Eagle library is imported (saving writes an .ospreylib); an Osprey one saves in place.
    openSources([{ name, text, ...(name.toLowerCase().endsWith('.ospreylib') ? { handle } : {}) }]);
    clearSampleLink();
  } catch (e) {
    showError(`Could not open ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Projects and libraries opened or saved lately (Chromium: their file handles), newest first. */
interface Recent { name: string; handle: FileHandle; path?: string }
let recent: Recent[] = [];
const RECENT_MAX = 8;
/** Kept as stored: a handle in the browser, a path (and no handle) in the native app. */
const RECENT_KEY = isNative() ? 'recent-native' : 'recent';
const storedRecent = () => recent.map((r) => (r.path ? { name: r.name, path: r.path } : r));

async function loadRecent(): Promise<void> {
  try {
    const stored = (await idbGet<(Recent | { name: string; path: string })[]>(RECENT_KEY)) ?? [];
    recent = stored.map((r) => ('path' in r && r.path ? { name: r.name, path: r.path, handle: nativeFile(r.path) } : (r as Recent)));
  } catch {
    recent = [];
  }
}

function addRecent(name: string, handle: FileHandle | undefined): void {
  if (!handle || !/\.(osprey|ospreylib)$/i.test(name)) return;
  const path = pathOf(handle);
  const same = (r: Recent) => (path ? r.path === path : r.name === name);
  recent = [{ name, handle, ...(path ? { path } : {}) }, ...recent.filter((r) => !same(r))].slice(0, RECENT_MAX);
  void idbSet(RECENT_KEY, storedRecent()).catch(() => { /* not remembered */ });
}

async function openRecent(r: Recent): Promise<void> {
  if (!confirmDiscard()) return;
  const h = r.handle as FileHandle & { requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState> };
  try {
    if (h.requestPermission && (await h.requestPermission({ mode: 'readwrite' })) !== 'granted') return;
    const file = await h.getFile();
    openSources([{ name: file.name, text: await file.text(), handle: r.handle }]);
    clearSampleLink();
    addRecent(file.name, r.handle);
  } catch (e) {
    recent = recent.filter((x) => x !== r);
    void idbSet(RECENT_KEY, storedRecent()).catch(() => { /* not remembered */ });
    showError(`Could not open ${r.name} (moved or deleted?): ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * The sample libraries, design rules, CAM job, JLCPCB parts table and subcircuits: not built into the app (the user directory
 * holds what is used), only copied into it by Preferences ▸ Add the samples. Each loads on
 * demand, as its own chunk.
 */
type Glob = Record<string, () => Promise<unknown>>;
const sampleUserFiles: [Sub, Glob][] = [
  ['libraries', {
    ...import.meta.glob('../samples/osprey/*.ospreylib', { query: '?raw', import: 'default' }),
    ...import.meta.glob('../samples/eagle/*.lbr', { query: '?raw', import: 'default' }),
  }],
  ['rules', import.meta.glob('../samples/eagle/*.dru', { query: '?raw', import: 'default' })],
  ['cam', import.meta.glob('../samples/eagle/*.cam', { query: '?raw', import: 'default' })],
  ['parts', import.meta.glob('../samples/parts/*.json', { query: '?raw', import: 'default' })],
  ['subcircuits', import.meta.glob('../samples/subcircuits/*.osprey', { query: '?raw', import: 'default' })],
];

/** Copy the sample libraries, design rules, CAM job, parts table and subcircuits into the user directory (those not there). */
async function addSamplesToUserDir(): Promise<number> {
  let n = 0;
  const sets = sampleUserFiles;
  for (const [sub, glob] of sets) {
    for (const path of Object.keys(glob).sort()) {
      const name = path.split('/').pop()!;
      if (userDir.has(sub, name)) continue;
      await userDir.write(sub, name, (await glob[path]!()) as string);
      n++;
    }
  }
  return n;
}

async function reconnectUserDir(): Promise<void> {
  try {
    if (await userDir.reconnect()) flash(`User directory ${userDir.label} connected`);
  } catch (e) {
    showError(`Could not reconnect ${userDir.label}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Run a user directory action, reporting failures; refreshes Preferences if open. */
async function userDirAction(what: string, fn: () => Promise<string | void>): Promise<void> {
  try {
    const msg = await fn();
    if (msg) flash(msg);
  } catch (e) {
    showError(`Could not ${what}: ${e instanceof Error ? e.message : String(e)}`);
  }
  renderPreferences();
}

const userDirPanel = document.createElement('section');
userDirPanel.id = 'userdir-panel';
userDirPanel.className = 'userdir-panel';
userDirPanel.hidden = true;
$('project-panel').before(userDirPanel);

/** A note at the top of the left panel: set up a user directory, or reconnect it after a reload. */
function renderUserDirPanel(): void {
  const dismissed = storeGet('osprey.userdir.dismissed') === '1';
  if (userDir.status === 'needs-permission') {
    userDirPanel.replaceChildren(
      el('p', '', `The user directory ${userDir.label} needs your permission again (the browser asks after a reload).`),
      button('Reconnect', () => void reconnectUserDir()),
    );
    userDirPanel.hidden = false;
  } else if (userDir.status === 'none' && !dismissed && (userDir.canPickFolder || userDir.canUseBrowser)) {
    const later = button('Not now', () => {
      storeSet('osprey.userdir.dismissed', '1');
      renderUserDirPanel();
    });
    later.className = 'secondary';
    userDirPanel.replaceChildren(
      el('p', '', 'Keep your libraries, design rules and CAM jobs in one place: a user directory.'),
      button('Set up…', openPreferences),
      later,
    );
    userDirPanel.hidden = false;
  } else userDirPanel.hidden = true;
}

/** The Preferences dialog's content, while it is open. */
let preferencesBody: HTMLElement | undefined;

function openPreferences(): void {
  preferencesBody = document.createElement('div');
  preferencesBody.className = 'preferences';
  renderPreferences();
  showDialog('Preferences', [preferencesBody], () => {
    preferencesBody = undefined;
    afterCommand();
  });
}

function renderPreferences(): void {
  const body = preferencesBody;
  if (!body) return;
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const counts = () => [
    count(userDir.list('libraries').length, 'library', 'libraries'),
    count(userDir.list('rules').length, 'design rules file', 'design rules files'),
    count(userDir.list('cam').length, 'CAM job', 'CAM jobs'),
    count(userDir.list('parts').length, 'parts table', 'parts tables'),
    count(userDir.list('subcircuits').length, 'subcircuit project', 'subcircuit projects'),
  ].join(', ');
  const status = userDir.status === 'ready'
    ? `${userDir.where === 'browser' ? 'Kept in this browser' : `The folder ${userDir.label}`}: ${counts()}.`
    : userDir.status === 'needs-permission' ? `The folder ${userDir.label}: the browser needs your permission again.`
    : 'Not set up yet.';
  const row = el('div', 'pref-buttons', '');
  if (userDir.status === 'needs-permission') row.append(button('Reconnect', () => void userDirAction('reconnect', async () => void (await reconnectUserDir()))));
  if (userDir.canPickFolder) {
    row.append(button(userDir.where === 'folder' ? 'Choose another folder…' : 'Choose a folder…', () => void userDirAction('use that folder', async () => {
      if (await userDir.choose()) return `User directory: ${userDir.label}`;
    })));
  }
  if (userDir.canUseBrowser && userDir.where !== 'browser') {
    row.append(button('Keep in this browser', () => void userDirAction('use the browser storage', async () => {
      await userDir.useBrowser();
      return 'User directory: kept in this browser';
    })));
  }
  const ready = userDir.status === 'ready';
  const files = el('div', 'pref-buttons', '');
  if (ready) {
    files.append(
      button('Add the samples', () => void userDirAction('add the samples', async () => {
        const n = await addSamplesToUserDir();
        return n ? `Added ${n} sample file(s) to ${userDir.label}` : 'The samples are there already';
      })),
      button('Export zip', () => void userDirAction('export', async () => {
        const r = await saveFile(await userDir.exportZip(), 'osprey-user-directory.zip', undefined, 'zip');
        if (r) return 'Exported the user directory as a zip';
      })),
      button('Import zip…', () => {
        const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.zip' });
        input.addEventListener('change', () => {
          const f = input.files?.[0];
          if (f) void userDirAction(`import ${f.name}`, async () => `Imported ${await userDir.importZip(new Uint8Array(await f.arrayBuffer()))} file(s) from ${f.name}`);
        });
        void chooseFiles(input, 'Zip archive').catch(fileError);
      }),
    );
  }
  const check = (label: string, on: boolean, set: (v: boolean) => void) => {
    const l = el('label', 'check-row', '');
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: on });
    box.addEventListener('change', () => {
      set(box.checked);
      renderPreferences();
    });
    l.append(box, document.createTextNode(` ${label}`));
    return l;
  };
  const tht = $<HTMLInputElement>('lcsc-tht');
  body.replaceChildren(
    el('h3', '', 'User directory'),
    el('p', 'pref-note', 'libraries/ (.ospreylib, .lbr) for Add part, Copy from and updating projects as they open; rules/ (.dru) for Load design rules; cam/ (.cam) for File ▸ CAM. Saving a library writes it there.'),
    el('p', '', status),
    row,
    ...(ready ? [files] : []),
    el('h3', '', 'View'),
    check('Show block outlines (Shift+B)', showBlocks, setShowBlocks),
    check('Show poured copper (P)', showPours, setShowPours),
    el('h3', '', 'Placement'),
    el('p', 'pref-note', 'Rules for Place parts, Polish placement and Autoroute.'),
    placeGapRow(),
    check('Two-pin connectors with a ground pin: ground pin down', placePrefs().groundPinDown, (v) => setPlacePref('groundPinDown', v ? '1' : '0')),
    placeUnderRow(),
    el('h3', '', 'JLCPCB parts'),
    check('Include through-hole parts', lcscThroughHole(), (v) => {
      tht.checked = v;
      tht.dispatchEvent(new Event('change'));
    }),
  );
}

/** Preferences ▸ Placement: the least gap between part outlines. */
function placeGapRow(): HTMLElement {
  const l = el('label', 'pref-row', 'Least gap between part outlines (mm) ');
  const input = Object.assign(document.createElement('input'), { type: 'number', step: '0.01', min: '0', value: String(placePrefs().bodyGap) });
  input.style.width = '5em';
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (Number.isFinite(v) && v >= 0) setPlacePref('bodyGap', String(v));
    input.value = String(placePrefs().bodyGap);
  });
  l.append(input);
  return l;
}

/** Preferences ▸ Placement: ground vias under their own part. */
function placeUnderRow(): HTMLElement {
  const l = el('label', 'pref-row', 'Ground vias under their part ');
  const sel = document.createElement('select');
  for (const [v, t] of [['no', 'never'], ['allow', 'when nothing else fits'], ['prefer', 'first']] as const) {
    sel.append(Object.assign(document.createElement('option'), { value: v, textContent: t, selected: placePrefs().groundViasUnder === v }));
  }
  sel.addEventListener('change', () => setPlacePref('groundViasUnder', sel.value));
  l.append(sel);
  return l;
}

/**
 * The JLCPCB parts tables in the user directory's parts/ folder, read again whenever it changes
 * (Assign and the JLCPCB parts panel use them; none without a user directory).
 */
let partsLoad = 0;
async function loadPartsTables(): Promise<void> {
  const load = ++partsLoad;
  const parts: LcscPart[] = [];
  if (userDir.status === 'ready') {
    for (const name of userDir.list('parts')) {
      try {
        parts.push(...readLcscTable(await userDir.read('parts', name), `parts/${name}`));
      } catch (e) {
        showError(`Could not read the parts table ${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  if (load !== partsLoad) return;
  setLcscParts(parts);
  renderLcscPanel();
}

userDir.onChange(() => {
  void loadPartsTables();
  dirLibraries.clear();
  renderPartsSources();
  if (!partsPanel.hidden) void renderPartsPanel();
  if (!drcPanel.hidden) renderDrcPanel();
  renderUserDirPanel();
  renderPreferences();
});

// ---------------------------------------------------------------------------
// Commands: the menus, shortcuts and palette all run these (src/app/commands.ts).

const commands = new Commands();
const onBoard = () => !!project?.board && view === 'board';
const onSchematic = () => !!project?.schematic && view === 'schematic';
const inDesign = () => !!project && (view === 'board' || view === 'schematic');
const canEditBoard = () => editable() && onBoard();
const toggleWire = () => (wiring ? stopWiring(true) : startWiring());
const toggleRoute = () => (routing ? stopRouting(true) : startRouting());

commands.add(
  // File
  { id: 'file.new-project', menu: 'File', group: 'new', label: 'New project', keys: ['Ctrl+N'], run: newProject },
  { id: 'file.new-library', menu: 'File', group: 'new', label: 'New library', domId: 'new-lib-btn', title: 'Start a new, empty library (.ospreylib)', run: newLibrary },
  { id: 'file.open-project', menu: 'File', group: 'open', label: 'Open project…', domId: 'open-btn', keys: ['Ctrl+O'], title: 'Open an Osprey project (.osprey). Files can also be dropped on the canvas.', run: () => openViaDialog('project') },
  { id: 'file.open-library', menu: 'File', group: 'open', label: 'Open library…', title: 'Open an Osprey library (.ospreylib), or an Eagle library (.lbr) as one, to edit', run: () => openViaDialog('library') },
  {
    id: 'file.open-userdir', menu: 'File', group: 'open', label: 'Open from user directory', visible: () => userDir.status === 'ready',
    title: () => `Libraries in ${userDir.label}: saving writes back there`,
    children: () => userDir.list('libraries').map((name): Command => ({
      id: `file.userdir.${name}`, label: name, run: () => openFromUserDir(name),
    })),
  },
  {
    id: 'file.open-recent', menu: 'File', group: 'open', label: 'Open recent', visible: canPickFiles,
    children: () => recent.map((r): Command => ({ id: `file.recent.${r.name}`, label: r.name, run: () => openRecent(r) })),
  },
  {
    id: 'file.copy-parts', menu: 'File', group: 'open', label: 'Copy parts from library…',
    title: 'Copy components, symbols and footprints from one library (Osprey or Eagle .lbr, or a project\'s) into another',
    run: copyPartsDialog,
  },
  { id: 'file.import-eagle', menu: 'File', group: 'eagle', label: 'Import Eagle…', title: 'Import an Eagle schematic and board (select both), or an Eagle library (.lbr)', run: () => openViaDialog('eagle') },
  {
    id: 'file.export-eagle', menu: 'File', group: 'eagle', label: 'Export Eagle…', domId: 'export-btn',
    title: () => (library ? 'Export the library as an Eagle library (.lbr)' : 'Export the project as an Eagle schematic and board (.sch + .brd)'),
    enabled: () => !!project || !!library, run: exportToEagle,
  },
  { id: 'file.save', menu: 'File', group: 'save', label: 'Save', keys: ['Ctrl+S'], enabled: () => !!editor || !!library, run: () => save() },
  { id: 'file.save-as', menu: 'File', group: 'save', label: 'Save as…', keys: ['Ctrl+Shift+S'], enabled: () => !!editor || !!library, run: () => save(true) },
  {
    id: 'file.cam', menu: 'File', group: 'cam', label: 'CAM', title: 'Manufacturing files: Gerber and Excellon drill, zipped',
    children: () => [
      { id: 'cam.default', domId: 'cam-default', group: 'jobs', label: `${DEFAULT_JOB.name} (.zip)`, enabled: () => !!project?.board, run: () => makeCam(DEFAULT_JOB) },
      ...dirFiles('cam').map(({ key, name }): Command => ({
        id: `cam.job.${name}`, group: 'jobs', label: `Job ${name}`, enabled: () => !!project?.board, run: () => camFromJob(key),
      })),
      { id: 'cam.open', domId: 'cam-open', group: 'file', label: 'From a .cam job file…', enabled: () => !!project?.board, run: () => void chooseFiles(camInput, 'Eagle CAM job').catch(fileError) },
    ],
  },
  {
    id: 'file.assembly', menu: 'File', group: 'cam', label: 'Assembly', title: "Bill of materials and pick-and-place (.csv), in JLCPCB's format",
    children: () => [
      { id: 'cam.assembly', domId: 'cam-assembly', label: 'SMD parts', enabled: () => !!project?.board, run: () => makeAssembly(false) },
      { id: 'cam.assembly-tht', domId: 'cam-assembly-tht', label: 'SMD and through-hole parts', enabled: () => !!project?.board, run: () => makeAssembly(true) },
    ],
  },
  {
    id: 'file.reconnect', menu: 'File', group: 'prefs', label: () => `Reconnect ${userDir.label}`, visible: () => userDir.status === 'needs-permission',
    title: 'The browser asks again for the user directory after a reload', run: reconnectUserDir,
  },
  { id: 'file.preferences', menu: 'File', group: 'prefs', label: 'Preferences…', run: openPreferences },

  // Edit
  { id: 'edit.undo', menu: 'Edit', group: 'history', label: () => (editor?.history.undoLabel ? `Undo ${editor.history.undoLabel}` : 'Undo'), keys: ['Ctrl+Z'], enabled: () => !!editor?.history.canUndo || !!move, run: undoCmd },
  { id: 'edit.redo', menu: 'Edit', group: 'history', label: () => (editor?.history.redoLabel ? `Redo ${editor.history.redoLabel}` : 'Redo'), keys: ['Ctrl+Y', 'Ctrl+Shift+Z'], enabled: () => !!editor?.history.canRedo, run: redoCmd },
  { id: 'edit.cut', menu: 'Edit', group: 'clip', label: 'Cut', keys: ['Ctrl+X'], nativeKeys: true, enabled: () => editable() && selection.size > 0, run: () => clipboardCmd('cut') },
  { id: 'edit.copy', menu: 'Edit', group: 'clip', label: 'Copy', keys: ['Ctrl+C'], nativeKeys: true, enabled: () => !!editor && selection.size > 0, run: () => clipboardCmd('copy') },
  { id: 'edit.paste', menu: 'Edit', group: 'clip', label: 'Paste', keys: ['Ctrl+V'], nativeKeys: true, enabled: editable, run: pasteCmd },
  { id: 'edit.delete', menu: 'Edit', group: 'clip', label: 'Delete', keys: ['Delete', 'Backspace'], enabled: editable, run: deleteCmd },
  {
    id: 'edit.select-all', menu: 'Edit', group: 'clip', label: 'Select all', keys: ['Ctrl+A'], enabled: () => !!index,
    run: () => {
      if (!index) return;
      const all = [...index.ownerPrims.entries()]
        .filter(([, ids]) => ids.some((i) => isVisible(index!.scene.prims[i]!.layer)))
        .map(([id]) => id);
      selection.select(all, 'replace');
    },
  },
  { id: 'edit.move', menu: 'Edit', group: 'verbs', label: 'Move', keys: ['M'], enabled: editable, run: () => beginMove(cursor, false) },
  { id: 'edit.rotate', menu: 'Edit', group: 'verbs', label: 'Rotate', keys: ['R'], enabled: editable, run: () => rotateCmd(1) },
  { id: 'edit.rotate-back', menu: 'Edit', group: 'verbs', label: 'Rotate clockwise', keys: ['Shift+R'], enabled: editable, run: () => rotateCmd(-1) },
  { id: 'edit.flip', menu: 'Edit', group: 'verbs', label: () => (view === 'board' ? 'Flip to the other side' : 'Mirror'), keys: ['F'], enabled: editable, run: mirrorCmd },
  { id: 'edit.name', menu: 'Edit', group: 'fields', label: 'Name…', keys: ['N'], enabled: () => !!editor, run: () => focusField(['name', 'net']) },
  { id: 'edit.value', menu: 'Edit', group: 'fields', label: 'Value…', keys: ['V'], enabled: () => !!project, run: () => focusField(['value']) },
  {
    id: 'edit.block', menu: 'Edit', group: 'fields', label: 'Block…', keys: ['B'], enabled: inDesign,
    run: () => (selectedParts().length ? focusField(['block']) : flash('Select the parts to put in a block first')),
  },

  // View
  {
    id: 'view.switch', menu: 'View', group: 'view', label: () => `Switch to ${view === 'board' ? 'schematic' : 'board'}`, keys: ['Tab'], enabled: () => views().length > 1,
    run: () => {
      const vs = views();
      switchView(vs[(vs.indexOf(view) + 1) % vs.length]!);
    },
  },
  { id: 'view.fit', menu: 'View', group: 'view', label: 'Zoom to fit', keys: ['Home'], run: fitView },
  { id: 'view.blocks', menu: 'View', group: 'show', label: 'Show blocks', keys: ['Shift+B'], enabled: inDesign, checked: () => showBlocks, run: () => setShowBlocks(!showBlocks) },
  { id: 'view.pours', menu: 'View', group: 'show', label: 'Show poured copper', keys: ['P'], enabled: onBoard, checked: () => showPours, run: () => setShowPours(!showPours) },
  { id: 'view.next-layer', menu: 'View', group: 'layers', label: 'Next copper layer', keys: ['L'], enabled: () => onBoard() && !routing && !pouring, run: () => setActiveLayer(nextLayer(activeLayer)) },
  { id: 'view.layers-all', menu: 'View', group: 'layers', label: 'Show all layers', enabled: () => !!index, run: () => setAllLayers(true) },
  { id: 'view.layers-none', menu: 'View', group: 'layers', label: 'Hide all layers', enabled: () => !!index, run: () => setAllLayers(false) },

  // Tools
  {
    id: 'tools.add-part', menu: 'Tools', group: 'draw', label: 'Add part', keys: ['A'], enabled: () => !!project && view === 'schematic',
    run: () => {
      partsFilter.focus();
      partsFilter.select();
    },
  },
  { id: 'tools.wire', menu: 'Tools', group: 'draw', label: 'Draw wires', keys: ['W'], enabled: () => !!project && view === 'schematic', checked: () => !!wiring, run: toggleWire },
  { id: 'tools.route', menu: 'Tools', group: 'draw', label: 'Route traces', keys: ['W'], enabled: () => !!project && view === 'board', checked: () => !!routing, run: toggleRoute },
  { id: 'tools.text', menu: 'Tools', group: 'draw', label: 'Add text', keys: ['T'], enabled: () => inDesign() && !!(view === 'board' ? project!.board : project!.schematic), checked: () => placingText, run: () => (placingText ? stopText(true) : startText()) },
  { id: 'tools.pour', menu: 'Tools', group: 'draw', label: 'Draw a pour', enabled: onBoard, checked: () => !!pouring, run: () => (pouring ? stopPouring(true) : startPouring()) },
  { id: 'tools.via', menu: 'Tools', group: 'draw', label: 'Place vias', enabled: onBoard, checked: () => !!vias, run: () => (vias ? stopVias(true) : startVias()) },
  { id: 'tools.suggest-blocks', menu: 'Tools', group: 'auto', label: 'Suggest blocks', enabled: () => editable() && inDesign(), run: suggestBlocksCmd },
  {
    id: 'tools.place', menu: 'Tools', group: 'auto', label: 'Place parts', enabled: canEditBoard, run: placeBlocksCmd,
    title: "Place the board's unlocked parts by optimisation (short, uncrossed signal connections, decoupling caps at their pins, room for ground vias, a reachable VCC pour, parts lined up), routing the best results to pick one; layout rules in Preferences ▸ Placement. Runs in the background; one undo step.",
  },
  {
    id: 'tools.place-polish', menu: 'Tools', group: 'auto', label: 'Polish placement', enabled: canEditBoard, run: () => placeCmd(true),
    title: 'Improve the placement as it is, with small moves only: it keeps its arrangement. Runs in the background; one undo step.',
  },
  {
    id: 'tools.autoroute', menu: 'Tools', group: 'auto', label: 'Autoroute', domId: 'autoroute-btn', enabled: canEditBoard, run: autorouteCmd,
    title: "Route the easy part of the board: a via for each SMD ground pad, then signal connections shortest first on the top layer (short bottom hops through vias where the top is blocked), then pours: VCC on top, GND on the bottom. What doesn't route stays an airwire. One undo step; DRC runs after.",
  },
  {
    id: 'tools.labels', menu: 'Tools', group: 'auto', label: 'Arrange labels', domId: 'labels-btn', enabled: canEditBoard, run: arrangeLabelsCmd,
    title: 'Move part names and values that sit on pads, vias, holes, silkscreen outlines, the board edge or each other to a clear spot next to their part. Labels already clear stay put. One undo step.',
  },
  { id: 'tools.erc', menu: 'Tools', group: 'check', label: 'Check electrical rules', enabled: onSchematic, run: runErc },
  { id: 'tools.drc', menu: 'Tools', group: 'check', label: 'Check design rules', enabled: onBoard, run: runDrc },
  {
    id: 'tools.load-rules', menu: 'Tools', group: 'check', label: 'Load design rules',
    children: () => [
      ...dirFiles('rules').map(({ key, name }): Command => ({
        id: `rules.${name}`, group: 'files', label: name, enabled: canEditBoard, run: () => loadRulesFrom(key),
      })),
      { id: 'rules.open', group: 'open', label: 'From a .dru file…', enabled: canEditBoard, run: () => void chooseFiles(druInput, 'Eagle design rules').catch(fileError) },
    ],
  },
  { id: 'tools.lcsc', menu: 'Tools', group: 'parts', label: 'Assign LCSC parts', enabled: () => editable() && inDesign(), run: assignLcscCmd },
  {
    id: 'tools.update-library', menu: 'Tools', group: 'parts', label: 'Update from the chosen library',
    title: 'Update the project from the library chosen in the Add part panel', enabled: () => !partsPanel.hidden && !$<HTMLButtonElement>('parts-update').disabled,
    run: updateFromLibraryCmd,
  },

  // Help
  { id: 'help.shortcuts', menu: 'Help', label: 'Shortcuts', keys: ['?'], run: () => showShortcuts(commands, afterCommand) },
  { id: 'help.palette', menu: 'Help', label: 'Command palette…', keys: ['Ctrl+Shift+P', 'F1'], run: () => openPalette(commands, afterCommand) },
  {
    id: 'help.about', menu: 'Help', label: 'About Osprey',
    run: () => showDialog('Osprey', [
      Object.assign(document.createElement('p'), { textContent: 'Browser-based electronic CAD built around noun-verb editing: select, then act.' }),
      Object.assign(document.createElement('p'), { textContent: 'Projects are single .osprey files; Eagle files are imported and exported.' }),
    ], afterCommand),
  },
);

/** After a command from a menu or the palette: the canvas has the keys again (unless a field was focused). */
function afterCommand(): void {
  if (isTextEntry(document.activeElement) || document.querySelector('dialog[open]')) return;
  canvas.focus({ preventScroll: true });
}

const menuBar = new MenuBar($('menubar'), commands, afterCommand);

// Toolbar
fileInput.addEventListener('change', () => {
  void openDropped([...(fileInput.files ?? [])]);
  fileInput.value = '';
});
for (const b of viewToggle.querySelectorAll<HTMLButtonElement>('button')) {
  b.addEventListener('click', () => {
    switchView(b.dataset.view as ViewKind);
    canvas.focus({ preventScroll: true });
  });
}
$('fit-btn').addEventListener('click', fitView);
textBtn.addEventListener('click', () => (placingText ? stopText(true) : startText()));
$('new-component-btn').addEventListener('click', () => {
  if (!editor || !library) return;
  const c = editor.addComponent();
  showLibraryItem('component', c.id);
  flash(`New component ${componentName(c.id)}: add its gates (symbols) and a footprint in the inspector`);
});
for (const kind of ['symbol', 'footprint'] as const) {
  $(`new-${kind}-btn`).addEventListener('click', () => {
    if (!editor || !library) return;
    const item = editor.addLibraryItem(kind);
    showLibraryItem(kind, item.id);
    flash(`New ${kind} ${componentName(item.id)}: name it in the inspector, then draw it with the tools above`);
  });
}
for (const b of drawTools.querySelectorAll<HTMLButtonElement>('button')) {
  b.addEventListener('click', () => {
    const tool = b.dataset.tool as DraftTool;
    if (drafting?.tool === tool) stopDrafting(true);
    else startDrafting(tool);
  });
}
pourBtn.addEventListener('click', () => (pouring ? stopPouring(true) : startPouring()));
viaBtn.addEventListener('click', () => (vias ? stopVias(true) : startVias()));
wireBtn.addEventListener('click', () => (view === 'board' ? toggleRoute() : toggleWire()));
undoBtn.addEventListener('click', undoCmd);
redoBtn.addEventListener('click', redoCmd);
saveBtn.addEventListener('click', () => void save());
sheetSelect.addEventListener('change', () => {
  stopWiring();
  stopPlacing();
  rebuildScene({ fit: true, keepSelection: false });
  canvas.focus({ preventScroll: true });
});
$('layers-all').addEventListener('click', () => setAllLayers(true));
$('layers-none').addEventListener('click', () => setAllLayers(false));
libraryFilter.addEventListener('input', renderLibraryList);

// Drag and drop
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  dropOverlay.hidden = false;
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.hidden = true;
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  void openDropped([...(e.dataTransfer?.files ?? [])]);
});

new ResizeObserver(resize).observe(stage);

// ---------------------------------------------------------------------------

function storeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storeSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable (private mode etc.): not essential.
  }
}

resize();
const recentLoaded = loadRecent();
// The user directory comes first, so the project opened next is updated from its libraries.
void userDir.init()
  .catch((e: unknown) => console.warn('User directory not available:', e))
  .finally(async () => {
    renderUserDirPanel();
    if (await openStartupFile()) return;
    // A link to a sample wins; otherwise the project open last time, else a sample.
    if (!parseSampleLink(location.hash, sampleList()).key && (await openLastProject())) return;
    initSamples();
  });

/**
 * Open the newest project in the recent files, as at the end of the last session. In the native
 * app it's a path, read again; the browser reopens it only while the file's permission still
 * holds (a new permission needs a click). False if there's none or it can't be read.
 */
async function openLastProject(): Promise<boolean> {
  await recentLoaded;
  const r = recent.find((x) => /.osprey$/i.test(x.name));
  if (!r) return false;
  const h = r.handle as FileHandle & { queryPermission?(o: { mode: 'read' }): Promise<PermissionState> };
  try {
    if (h.queryPermission && (await h.queryPermission({ mode: 'read' })) !== 'granted') return false;
    const file = await h.getFile();
    openSources([{ name: file.name, text: await file.text(), handle: r.handle }]);
    clearSampleLink();
    return true;
  } catch (e) {
    console.warn(`Could not reopen ${r.name}:`, e);
    return false;
  }
}

/** In the native app, open the file it was started with (a project double-clicked in Explorer). */
async function openStartupFile(): Promise<boolean> {
  if (!isNative()) return false;
  try {
    const handle = await startupFile();
    if (!handle) return false;
    const file = await handle.getFile();
    openSources([{ name: file.name, text: await file.text(), handle }]);
    clearSampleLink();
    addRecent(file.name, handle);
    return true;
  } catch (e) {
    showError(`Could not open the file Osprey was started with: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

// Installed as an app (a PWA), the service worker keeps every file cached so it runs with no
// server; see vite.config.ts. Only in builds: the dev server serves fresh files. Not in the
// native app (Tauri), whose files are in the executable: a cache would only keep stale copies.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !('__TAURI_INTERNALS__' in window)) {
  navigator.serviceWorker.register('./sw.js').catch((e: unknown) => console.warn('Service worker not registered:', e));
}

// ---------------------------------------------------------------------------
// Development: a hook for scripts/drive.mjs and the UI tests (test/ui), so they read the
// editor's state rather than pixels. Not in builds.

if (import.meta.env.DEV) {
  const mode = () =>
    drafting ? `draw:${drafting.tool}` : placingText ? 'text' : placing ? 'place' : wiring ? 'wire' : routing ? 'route' : pouring ? 'pour' : vias ? 'via'
      : move ? 'move' : cornerDrag ? 'corner' : lineDrag ? 'line-end' : undefined;
  Object.assign(window, {
    __osprey: {
      get project() { return project; },
      get editor() { return editor; },
      get drc() { return drcResult; },
      get erc() { return ercResult; },
      /** Open the menu (and submenus) holding an item, by its data-menu path ("File/CAM"). */
      revealMenu(path: string) { menuBar.reveal(path); },
      /** The command ids, as the menus, palette and command line know them. */
      commands: () => commands.list().map((c) => c.id),
      /** The user directory, and filling it with the samples (for tests: browser storage). */
      userDir,
      addSamplesToUserDir,
      /** Read the parts tables again (they load after each user directory change). */
      loadPartsTables,
      /** A world point (mm) in page CSS pixels, for clicking it. */
      toPage(x: number, y: number): Point {
        const r = canvas.getBoundingClientRect();
        const p = vp.toScreen(x, y);
        return { x: r.left + p.x, y: r.top + p.y };
      },
      /** A page point (CSS pixels) in world mm. */
      toWorld(x: number, y: number): Point {
        const r = canvas.getBoundingClientRect();
        return vp.toWorld(x - r.left, y - r.top);
      },
      /** What the editor shows, as plain data. */
      state() {
        const h = editor?.history;
        return {
          loaded: !!index,
          sample: openSample || undefined,
          view,
          mode: mode(),
          layer: view === 'board' ? activeLayer : undefined,
          selection: selectedOwners().map((o) => ({ kind: o.kind, label: o.label, ...(o.net ? { net: o.net } : {}) })),
          status: statusMsg.textContent || undefined,
          error: errorBox.hidden ? undefined : $('error-text').textContent,
          dialog: document.querySelector('dialog[open]') ? true : undefined,
          undo: h?.undoLabel,
          redo: h?.redoLabel,
          dirty: h?.dirty ?? false,
          drc: drcResult ? drcResult.violations.map((v) => `${v.kind}: ${v.message}`) : undefined,
          erc: ercResult ? ercResult.problems.filter((p) => !p.approved).map(ercKey) : undefined,
          ercApproved: ercResult?.problems.some((p) => p.approved) ? ercResult.problems.filter((p) => p.approved).map(ercKey) : undefined,
          viewport: { cx: round(vp.cx), cy: round(vp.cy), zoom: round(vp.zoom) },
        };
      },
    },
  });
}
