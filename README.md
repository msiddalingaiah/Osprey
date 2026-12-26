# Osprey

A browser-based electronic CAD tool built around noun-verb (select, then act) editing, starting from Eagle CAD designs.

![Osprey's schematic editor: part of a WWVB receiver, a JFET preamp feeding an ATtiny412, with the component library on the left and the selected part's properties on the right](docs/images/schematic.png)

![Osprey's board editor: the same receiver laid out on a two-layer board, routed, with a copper pour on the top side](docs/images/board.png)

## Status

An Osprey **project** is one `.osprey` file holding a schematic and its board as a single
native model (see [docs/format.md](docs/format.md)). Eagle files are imported into it.

- **Menus:** File, Edit, View, Tools and Help hold the commands, each with its shortcut; the
  toolbar keeps Save, Undo and Redo, and the modes and settings (view, sheet, Wire/Route, Pour,
  Via, Text, layer, width, Fit). One command list drives the menus, the shortcuts and the
  **command palette** (Ctrl+Shift+P or F1: type part of a command's name or menu, Enter runs it);
  Help ▸ Shortcuts lists every key.
- **File ▸ New project** starts an empty schematic and a 50 × 40 mm board; **Open project…**
  opens an `.osprey` project, **Import Eagle…** an Eagle `.sch` + `.brd` pair (select both, or
  drop both on the canvas).
- **Save** (Ctrl+S) writes one `.osprey` file: JSON in a canonical, diff-friendly layout;
  **Save as…** (Ctrl+Shift+S) asks where. In Chromium browsers a project opened with Open
  project… is saved in place. The project is named
  after its file: opening `x.osprey`, or saving under a new name, makes the title, CAM and
  assembly zips (`x_CAM.zip`, `x_assembly.zip`) and Eagle export follow it. **Open recent**
  (Chromium) lists the last 8 projects and libraries opened or saved.
- **User directory** (File ▸ Preferences…): one place for the libraries (`libraries/`:
  `.ospreylib`, `.lbr`), design rules (`rules/`: `.dru`), CAM jobs (`cam/`: `.cam`) and
  JLCPCB parts tables (`parts/`: `.json`) and subcircuits (`subcircuits/`: `.osprey`, see Next) you keep. In Chrome and Edge it's a folder on disk, chosen once (after a reload the browser asks
  for permission again: **Reconnect**, in the left panel or the File menu); in any browser it can
  be kept in the browser's own storage, moved with **Export zip** and **Import zip…**. Add part,
  Copy from…, the update on opening a project, Load design rules, File ▸ CAM and the JLCPCB
  parts panel use its files (none are built into the app); **File ▸ Open from user directory** opens a library there, and Save
  writes it back; a new or imported library saves into `libraries/`. A `.dru` or `.cam` file
  opened from elsewhere is kept there too. **Add the samples** copies in the sample libraries,
  rules, CAM job and parts table. Until one is set up, a note at the top of the left panel offers it.
  Preferences also holds the view settings (block outlines, poured copper) and the JLCPCB
  through-hole choice.
- **Libraries:** open an Osprey library (File ▸ Open library…), or import an Eagle library (`.lbr`);
  Save writes an `.ospreylib` (the same canonical JSON) and Export Eagle writes an `.lbr`.
  The Library panel lists components, symbols or footprints (tabs, with counts), filtered by
  name or description. A component links to its gates' symbols and its variants' footprints,
  and a symbol or footprint to the components that use it.
- **Duplicating and copying** (library): **Duplicate** (in the inspector) copies the open item
  as NAME-2; a duplicated component uses the same symbols and footprints. **File ▸ Copy parts from
  library…** asks which library to copy into (one in the user directory, a new one, or another
  file), then where from: an Osprey or Eagle `.lbr` library, or a project's library (projects
  imported from Eagle often hold parts in no `.lbr`). (**Copy parts from another library…** in the
  Library panel copies into the open library, so it asks only where from.) The Copy panel lists the source above the Library panel; click an
  item to look at it (read only), double click or **Copy** to copy it into the library below, where
  copies are marked; **Done** ends it. Copies are renamed to the library's name
  ("madhu/DIODE" → "mine/DIODE"). A component brings its symbols and footprints; an item already
  here with the same content is reused, and a different one of the same name is copied as NAME-2
  rather than overwritten.
- **Editing symbols and footprints** (library): pins, pads, lines, shapes and text are objects
  of their own, selected, moved (symbols on a 0.1 inch grid, footprints on 0.635 mm; Alt for the
  fine grid), rotated, mirrored and deleted as on a sheet or board, with undo. The inspector
  changes a pin's name, direction, length, function, visibility, swap level and position, and
  a pad's name, size and roundness (SMD) or drill, diameter and shape, position and rotation.
  Renaming or deleting a pin or pad updates the pin-to-pad maps of the library's components
  that use it, so the library stays consistent.
- **Drawing symbols and footprints** (library): **File ▸ New library** starts an empty one; **+ Symbol**
  and **+ Footprint** add items, named in the inspector (as is the library). The toolbar's tools
  add pins (named P$1, P$2…, pointing in toward the origin), through-hole and SMD pads
  (numbered 1, 2…), lines (click the corners; double-click, Enter or Esc ends), rectangles,
  circles and text (`>NAME` and `>VALUE` show a part's). Each tool keeps placing until Esc.
  The inspector sets a graphic's layer, width, radius, text and size, and where it is.
- **Editing components** (library): **+ Component** adds one. Its gates (the symbols a part is
  drawn with) are objects on the canvas, added from the inspector, dragged into place, renamed,
  given an add level and swap level, and deleted. The inspector sets the prefix (R, U), whether
  the value is typed per part, and the description; and per variant (package option) its name,
  footprint (or none, for a supply symbol), and the pin-to-pad map: type each pin's pads ("1",
  or "4, 8" for a pin on two pads). A pad belongs to one pin. **Connect the rest** connects
  pins left open to free pads: the pad of the same name, else the next in order. Renaming a gate
  or changing a footprint keeps the map consistent. A component whose value is its name (a chip,
  a transistor) can have a default **LCSC part** number per variant (and technology), which its
  parts use unless they have their own; it is stored as a technology attribute, as Eagle keeps
  MF and MPN. Components with typed values (resistors) take the number on each part instead.
- **File ▸ Export Eagle…** writes the project back as an Eagle 9 `.sch` + `.brd`, with pad lists and
  airwires regenerated and the Eagle data Osprey doesn't model written back. Importing the
  exported files gives the same project again (checked on 152 real pairs).
- **Views:** schematic and board, switched with Tab or the toolbar toggle; each keeps its own
  zoom, layers and selection. Selected parts and nets carry across (cross-probing).
- **Selection** (the noun): click, Shift-click to add, Ctrl-click to toggle, box-select
  (left-to-right = fully inside; right-to-left = touching; a part counts as inside when its
  origin is). An inspector shows the selection's properties. Positions are shown in mm and in
  inches (to 0.001 in), in the inspector, the status bar and DRC; position fields take mm, or
  inches or mils with a unit (`0.4in, 0.2in`, `400mil 200mil`).
- **Commands** (the verbs): move (drag, or M then click), rotate (R), flip to the other board
  side / mirror in the schematic (F), delete (Del), rename part or net (N), value (V),
  smash/unsmash. Moves snap to the grid (Alt = fine grid). Undo/redo for everything.
- **Changing a part's package**: the inspector's **Variant** lists the variants of the part's
  component (0805, 1206…, each with its footprint). Choosing one changes the board footprint in
  place; pads follow from the pins, and DRC lists traces left on pads that moved. A variant
  without a footprint takes the part off the board; one with a footprint parks it beside the
  board if it had none.
- **Adding parts** (schematic): pick a component from the project's library, a library in the
  user directory, or an Osprey `.ospreylib` or Eagle `.lbr` opened for the session, then click to place each gate. The component, its symbols and
  footprints are copied into the project; the footprint is parked beside the board outline.
- **Updating from a library**: opening a project updates it from the Osprey libraries
  (`.ospreylib`: the user directory's, and any opened this session) as one undo step, so library edits
  reach every project that uses them (Eagle `.lbr` files aren't used: an older import shares
  the ids). For a library opened later, choose it in the Add part panel and press Update. Every component, symbol and footprint the project has from it is replaced by
  the library's version, and the schematic and board follow (new pad shapes and positions, pin
  to pad changes, LCSC numbers), in one undo step. Anything that no longer fits shows up in
  ERC (a wired pin or a part's variant that is gone) and DRC (pads moved off their traces).
- **Drawing wires** (schematic): wires snap to pins and wire ends and connect what they touch.
  A wire that connects different nets joins them, and the joined net keeps the strongest name
  (a supply name, then a name you gave it, then the lowest automatic N$n). If two nets you
  named meet, you choose which name stays. Board airwires follow straight away.
- **Connecting by name**: renaming a net (N on a wire) to a name another net has joins the two,
  wherever their pieces are drawn: wires, labels, traces, vias and pours become one net, in one
  undo step. Joining into a supply net (GND, say) works the same; a supply net itself keeps its
  name. Net names keep the case you type (`Sense` stays `Sense`; part names are upper case) but
  match without regard to it: `sense` joins `Sense`, whose spelling stays, so no two nets
  differ only in case. Block descriptions match net names the same way.
  When the net is connected by name in several places, Enter on the Net field of a wire asks:
  **All** renames the net, **Just this one** moves only that piece of wiring (to a new net, or
  the net of that name). A via works the same: on a net with other copper or connections you
  choose between renaming the whole net and putting just the via on the new (or named) net.
  Board copper left joining the two shows up in DRC. The Eagle export
  writes net names upper case, as Eagle has them.
- **Net labels** (schematic): renaming a net shows its new name: each piece of its wiring
  without a label gets one at a loose wire end (text running away from the wire), else in the
  middle of a wire, in the same undo step. An automatic N$n name gets none. A selected wire's
  **Show label** checkbox adds or removes the label of its piece; labels only show the name,
  nets connect by name either way. Drag a label to move it.
- **Copy and paste** (schematic): copy a selection of parts, wiring and drawing, and paste it
  as many times as needed; each copy floats until you click to place it. Names stay unique:
  C4 becomes the next free C, RF becomes RF1, automatic nets get new numbers, named nets a
  suffix (IN → IN_2), while supply nets (GND, VCC) join the existing net. A name that is free
  is kept, so cut and paste keeps names. The clipboard holds the components the parts use,
  so a selection can be pasted into another project.
  On the board, copy and paste is for vias: a pasted via keeps the copied via's net, so one
  GND via pastes as many stitching vias as needed (the net is created if the project lacks it).
- **Tools ▸ Autoroute** (board): routes the easy part of a board in one undo step. Each SMD pad on
  ground gets a short trace to its own via; then the signal connections, shortest first, go on
  the top layer at the net's width (10 mil by default), with a short run (up to 8 mm) on the
  bottom through two vias where the top is blocked, or, where even that fails (a bus passed
  straight through a long, crowded board), a run of any length on the bottom within 6 mm of a
  long edge, where it hardly disturbs the ground plane; then pours cover the board, the main supply
  (VCC) on top and ground on the bottom, and supply pads a pour can't reach are routed too.
  Ground vias are dogbones: set 0.3 mm clear of every pad, so an untented via neither wicks
  solder from the joint nor sinks the iron's heat into the plane, on a straight stub in line
  with the pad and the same length from every pad edge: straight out from the part first, then
  to either side; under the part only if Preferences ▸ Placement allows it (when nothing else
  fits, or first). Where no straight stub fits, the via goes on the nearest clear spot around
  the pad. No via goes on an SMD pad (solder would wick down it in reflow): signal vias keep
  0.1 mm from every SMD pad, or at least off it where that is the only way through; a
  connection that fits only through a via in a pad is left as an airwire. A route that meets
  its own net's copper on the way joins it there rather than crossing it (or, passing one of
  its own pads closer than the clearance, ends in it with a short stub, not a sliver of gap
  beside it), and a wild detour (a
  route more than 2.5 times its connection's length plus 4 mm) is not taken: it would wind round
  other parts and cross its own net, which reads as an overlap at a glance. The connection stays
  an airwire to route by hand, and Place, which routes its candidates, favours placements
  without one.
  Routes go around obstacles and are checked against the design rules before they are added;
  nothing is ripped up, so what doesn't route stays an airwire to finish by hand. What is
  already routed stays as it is (route the tricky parts by hand first; running it again only
  adds what is missing). DRC runs
  after.
- **Tools ▸ Arrange labels** (board): moves part names and values that sit on pads, vias, holes, silkscreen
  outlines, board text, the board edge or each other to a clear spot next to their part, in
  one undo step. Labels already clear stay where they are, so hand placement is kept. A moved
  label is centred on its spot, reading left to right or bottom to top, nearer its own part
  than any other. A label left more than 2.5 mm from its part (its part moved without it) moves
  back beside it. Place arranges labels after placing the parts.
- **Tools ▸ Place parts** (board, also the Blocks panel's **Place**): places the board's unlocked
  parts by optimisation, inside the board outline, in one undo step. A placement is scored the
  way a designer judges one: short signal connections (pad to pad; oscillator nets count
  double), few crossings, none running over another part, each decoupling cap's current loop
  short (the IC's power pin to the cap, and the cap's ground back to the IC's ground pin), parts
  lined up with their neighbours, connectors on an edge, every VCC pad reachable through the top
  pour, and room for a tidy via beside every ground pad; parts keep the outline gap and the
  placement rules' edge clearance. Each of six runs starts from a layout built from the
  connections (the most connected parts first, a decoupling cap at its IC's supply pin, every
  part at the legal spot nearest what it connects to; with placement hints, the signal path's
  stages in order along the board), and simulated annealing refines it, scoring each move by
  what it changes only. A fresh seed each time (shown when it's done) makes Place again give a
  new layout. The best results are routed on a copy
  to pick the one that routes shortest and cleanest (no unrouted connections, no via on a pad,
  few detours). If the best still leaves a connection unrouted, the part at the end with fewer
  signal connections (a programming header with one, say; supply pins don't count) is tried at
  the cheapest spots within 12 mm of the other end, the rest settled around it with a short
  polish, each routed, and the best kept if it routes better. Locked parts stay put; a layout group moves and turns whole, copper and all;
  a net whose pads are all on locked parts keeps its traces (a bus passed straight through, say)
  and the parts keep clear of them; other traces on nets of moved parts are taken up. With no
  outline, one is made (twice the parts' area, 2:1). It runs in the background, the runs at
  once across workers (one per processor core but one, at least two), with a progress panel
  (what is going on, a bar, and **Cancel**, or Esc: nothing changes). Each run has its own seed,
  so the result is the same however many run at once, and the command line's `place=seed:N`
  makes the layout a seed gave again. A run takes about 5–6 seconds for a 20-part board.
  **Placement hints** (`flow:` and `short:` in a block description, below; kept with the board)
  say what the designer knows: the signal path's stages in order, and the nets that must stay
  short (high-impedance inputs, tuned circuits, clocks) count three times. **Tools ▸ Polish
  placement** does the same from the placement as it is, with small moves only: it improves a
  placement without rearranging it.
- **Placement preferences** (File ▸ Preferences ▸ Placement, kept in the browser): the least gap
  between part outlines (0.38 mm), two-pin connectors with a ground pin placed ground pin down
  (on), and ground vias under their part (never; or when nothing else fits; or first). Place,
  Polish and Autoroute use them; the command line uses the defaults.
- **Routing traces** (board): start on a pad, via or trace end and the route takes its net.
  Legs bend at 45°; changing layer adds a via. Corners snap to the grid, except that a grid line
  within half a step of a pad of the net moves onto the pad's row or column, so a pad off the
  grid can be reached with a straight last leg. The route ends on copper of the same net, and
  the airwire it replaces disappears. The toolbar's **Width** picker, shown while routing,
  sets the trace width: the net's default (its class's width, else the board's most common
  one), a standard size from 6 to 50 mil, or Other… to type one in mm or mil ("0.3", "14mil");
  the choice is kept while the project is open, and widths under 5 mil show red (beyond what
  JLCPCB reliably makes). Via drill comes from the net class, else the board's most common one. Each leg is checked against other nets' copper and the board edge
  as you route. When the direct leg would break a clearance rule, the route goes around the
  obstacles instead (like Eagle's follow-me routing): a 45° path that keeps clear, found on a
  grid an eighth of the routing grid. If there's no way round on the current layer, it goes
  under through vias on the other layer (a via counts as 1.6 mm of trace, so one layer is
  preferred); copper only on the other layer, such as a bottom-side pad, is reached the same
  way. Where there is no way through at all, the leg shows red and isn't placed (Shift+click
  places the direct leg anyway; Shift+L a via).
- **Trace properties** (board): a selected trace's width (the same sizes, or Other…) and copper
  layer are editable in the inspector, for several selected traces at once too; each change is
  one undo step, and the DRC lists anything it crowds or disconnects.
- **Design-rule check** (board): the Design rules panel checks copper clearance between
  nets (Eagle's wire/pad/SMD/via distances), shorts, minimum trace width and drill, and copper
  near the board edge or holes, an outline left open (ends that don't meet), and lists every airwire left as unrouted (a board passes only
  when it is fully connected). Problems are listed; clicking one marks it on the board and selects
  what's involved (the view stays put), clicking it again unmarks it, and only the problems
  chosen are marked. The list updates as you edit. Rules come from the board
  (as imported from Eagle) and can be loaded from an Eagle `.dru` file; values the file doesn't
  set are kept. Poured copper is checked too, and so is copper drawn in a footprint (a solder
  jumper's shaped pads): it takes the net of the pad it touches, Autoroute keeps clear of it,
  and it isn't checked against its own footprint's pads (a jumper's gap is narrow by design).
- **Electrical rule check** (schematic): the Electrical rules panel finds what the board's DRC
  can't see. Errors: outputs driving each other or an open-collector output, an output driving
  a supply, different supplies joined, a pin on two nets. Warnings: unconnected pins, nets with
  a single pin (or wires and no pins), nets that only inputs listen to, wired not-connect pins,
  power pins that nothing supplies, pins a net lists that no wire reaches, pins touching a wire
  they aren't connected to, and parts missing from the board. Drafting warnings: a pin joined
  straight onto another pin with no wire between, and four or more wires meeting at one point
  (a pin counts as one; offset a branch to make two T junctions). Clicking a problem shows its
  sheet, marks it and selects what's involved; the list updates as you edit. **Approve**
  accepts a problem as it is (an unused pin, say): it is saved with the project, moves to the
  Approved list (where Unapprove brings it back) and no longer counts.
- **The copper layer** (board): the toolbar's **Layer** selector is the layer Route and Pour
  work on, remembered while the project is open; L switches it (with nothing active, while
  routing through a via, while drawing a pour). It follows the route when the route changes
  layer itself (starting on one-sided copper, or a detour through vias).
- **Text** (board and schematic): the **Text** button (or T) places a text where you click and
  opens its text field to type into (Shift+Enter starts a new line; Enter applies). On a sheet
  it goes on the info layer at 1.778 mm, for notes. On the board it goes on the top silkscreen, or the bottom one (mirrored, to
  read from below) when the layer is bottom; F flips it to the other side. The inspector sets
  the text, size, ratio (stroke width as a percentage of the size: the default 1.27 mm at 15% gives
  0.19 mm strokes), rotation, layer (silkscreen, document, fab) and position. Text is plotted into
  the silkscreen Gerbers; strokes thinner than 0.15 mm are reported when making CAM files.
  Text at 180° or 270° is flipped to read upright, as in Eagle, unless it spins. On the board,
  R on a text or a smashed name or value spins it, so it shows all four ways round: an IC's
  name can show which way pin 1 is. A spun label keeps turning with its part; labels never
  turned by themselves stay upright. The inspector's **Spin** sets it for a board text.
- **Drawing and editing pours** (board): the **Pour** button draws one: click the corners
  (45° edges; / for any angle), and click the first corner, double-click or press Enter to
  close it. The first click on copper picks the net (otherwise the last one used, or GND); L
  changes layer. A selected pour shows handles: drag a corner to move it, drag an edge's middle
  to add a corner, click a corner and press Del to remove it; the inspector lists the corners as
  x, y in mm, to type a position exactly. Its net, layer, width, isolation,
  rank, fill, thermals and orphans are edited in the inspector.
- **Placing vias** (board): the **Via** button places vias one click at a time (each its own
  undo step). A via on a pad, trace or via takes its net; anywhere else (in a pour too, which
  clears around it) it starts a new net of its own (N$n), named or connected in the inspector
  (stitching a ground pour: name a via GND). It snaps onto pads, vias and trace ends. The drill is the net class's, else the board's usual one, else 0.35 mm (13.8 mil:
  what most Eagle boards use). A via that breaks clearance is refused; Shift+click places it
  anyway.
- **Stretching drawing lines** (board, schematic): a selected line shows handles on its ends;
  drag one to move that end. The ends of other lines on the same layer that meet it move too,
  so dragging a board outline corner resizes the board and keeps the outline closed. The
  inspector shows the line's Start and End as x, y in mm: type a point (off the grid too) and
  press Enter to move that end the same way.
- **Pours are computed** (board): each polygon pour is filled much as Eagle does, but with one
  gap, its **isolate** (10 mil unless set), whatever the design rules say: that far from other
  nets' copper, inside the board outline and around holes; out of keep-out areas and cutouts, in
  rank order; the net's pads
  get thermal spokes (or connect fully with thermals off); islands that reach none of the net's
  copper are dropped (unless orphans are kept). Pours reflow after every edit (a drag reflows
  them when it ends). The **pour fill** checkbox in the Layers panel (or P) shows them filled or
  as outlines only (a pour's dashed outline shows only when it has no copper to show); that's just the view, so airwires and the DRC count the copper either way.
  Not yet: hatched fill (drawn solid), and removing copper narrower than the pour's width.
- **Assembly files** (board): **File ▸ Assembly** saves a bill of materials (`x_BOM.csv`) and a
  pick-and-place list (`x_CPL.csv`) in JLCPCB's format, as separate files ready to upload, in
  the same folder as the CAM zip: SMD parts, or SMD and through-hole parts (a choice in
  the submenu; a board house's standard assembly is SMD, through-hole parts are usually soldered by
  hand). Parts marked **Do not place** (a checkbox in the inspector, the part's DNP attribute)
  are left out too, and what was left out is listed. The BOM has JLCPCB's columns only (Comment,
  Designator, Footprint, LCSC Part #), one row per group of parts with the same value, footprint
  and LCSC part number. The pick-and-place list gives each part's centre (the
  middle of its pads, not its footprint's origin), side and rotation. A part's **LCSC part** is
  set in the inspector (C25804…; checked, kept through Eagle export), or comes from its
  component in the library (see below). Changing a part's value or variant changes its own
  number to the one for the new value or package, or removes it when the parts table has none. A number that is a table
  part of another value or package (left from an earlier value, say) is listed as **Wrong**, and
  Assign replaces it (or removes it, when the table has nothing for the part). Parts without one are
  pointed out, as JLCPCB then matches them by hand. The **JLCPCB parts** panel counts the parts
  with LCSC numbers, and its **Assign** button gives each chip resistor and capacitor (0603,
  0805) without one the JLCPCB Basic part for its value and package (else a preferred Extended
  one; capacitors C0G or X7R first, then X5R, then the lowest voltage from 25 V; a voltage or
  dielectric in the value, "10u 16V X5R", is kept to), in one undo step. The rest are listed
  with the reason (another package has the value, not a chip part…); click one to select it.
  Through-hole parts are left out, as in the assembly files, unless **Include through-hole
  parts** is checked.
  The table is read from the user directory's `parts/` folder (every `.json` there, together;
  without one Assign has nothing to give, and the panel says so). The sample
  (`samples/parts/lcsc-passives.json`, 295 parts, copied in by **Add the samples**) is cut down from
  `jlcpcb-components-basic-preferred.csv` of [CDFER/jlcpcb-parts-database](https://github.com/CDFER/jlcpcb-parts-database)
  (MIT license; JLCPCB's Basic and preferred parts in stock, rebuilt daily); see "Updating the JLCPCB parts table" below. Parts without a footprint (supply symbols)
  are left out. JLCPCB's zero rotation for some packages (SOT-23, diodes) differs from the
  library's, which their assembly preview shows: set the footprint's **JLCPCB rotation** (in the
  library, degrees counter-clockwise, e.g. -90 for madhu/SOT23-3) and the pick-and-place file
  corrects every part using it (the other way for parts on the bottom, which are flagged to
  check).
- **Folding panels**: the Blocks and JLCPCB parts panels fold to their heading with a click on
  it (its buttons still work); each stays folded or open, in both views, from one visit to the next.
- **Blocks** (schematic and board): parts that belong together (a filter, an oscillator) form a
  block, and blocks can sit inside blocks. Select parts and type a block in the inspector's
  **Block** field (or B): a name, or a path such as `rx/frontend` for a block inside `rx`; empty
  takes them out. Each block is outlined with right-angled corners and tinted in its own colour,
  the same in both views (Shift+B or the blocks checkbox shows or hides the outlines); supply
  symbols belong to none. **Select block** selects a block's parts, blocks inside it included.
  With a whole block selected (click it in the Blocks panel), the Block field renames it, the
  blocks inside following (`U1` → `mcu`: `U1/ADC` → `mcu/ADC`); a path moves it inside another,
  and empty dissolves it (the blocks inside move up a level).
  The **Blocks** panel lists the tree, each block in its outline's colour with its part count
  (click one to select it). **Suggest** gives every part without a block one, from the wiring:
  ICs and transistors anchor blocks (transistors wired to each other share one), other parts
  join the anchor they reach through the fewest, smallest signal nets (ties: the one drawn
  nearest), decoupling caps the nearest IC on their supply, and a connector bringing power in
  starts a `power` block; in a large block, a cluster hanging off a named net (ADC) becomes a
  block inside it. Parts already in a block keep it and pull their neighbours in, so naming one
  IC's block and suggesting again fills it in. One undo step.
  A part's block is its BLOCK attribute, so it is kept through Eagle export. Place weighs nets
  inside a block named Oscillator double. `test/bench-place.test.ts` measures Place against hand layouts: set
  `OSPREY_BENCH_DIR` to a folder of imported, hand-placed boards and it scores each one placed
  by hand and by Place (wiring, crossings, board size, rows and columns by pad or centre, and
  connectors on the edge) and writes the table to
  `bench-place.json` there. It is skipped without the folder, so the boards can stay private.
- **CAM output** (board): the **File ▸ CAM** submenu makes the manufacturing files as one zip (`x_CAM.zip`;
  in Chrome and Edge it asks for a folder once, and CAM and assembly files go there while the
  project is open; other browsers download them). If copper of different nets touches anywhere (DRC's
  shorts, pour fills included), it lists the shorts and asks before writing anything. Gerber
  (RS-274X with X2 file functions) for copper, solder mask, paste, silkscreen and the board
  outline, and an Excellon drill file (plated and unplated holes merged). The built-in job writes
  the common two-layer set (`.GTL`, `.GBL`, `.GTS`, … `.GKO`, `.XLN`, the files and layers of
  JLCPCB's Eagle job); an Eagle `.cam` job file (in the user directory's `cam/`, or opened) can be used instead. Pads are flashed with
  Eagle's apertures; mask openings and paste follow the stop and cream rules (vias tented below
  the via stop limit). Checked against Eagle's own CAM output for TA7358A: drill file, masks and
  paste identical, pads, vias and traces identical, outline identical; poured copper within 1%
  (see pours above). Silkscreen text is plotted in Roboto (below), where Eagle places its text
  and at the same height; text with strokes thinner than 0.15 mm, which fabs may not print
  well, is reported. Not yet: pick-and-place files.
- **Schematic generation** (`osprey generate x.blocks`): draws a schematic from a block
  description, a short text of blocks, parts and nets that an agent writes from a person's
  words (see [Block descriptions](#block-descriptions)). It is checked first (components and
  packages in the libraries, pins, pins on two nets, pins left unconnected), with problems by
  line; then the sheet is laid out as a person would: left to right by signal, from the input
  to the main IC, and top down from the supply: a rail (VCCA) is a line at the top, the parts on
  it hang right below it, and everything else flows down from what it hangs from toward ground
  (a collector under its tank, an emitter resistor under the emitter); the blocks off the path (power, an oscillator, an MCU's outputs) in a band below,
  each under what it connects to and laid out as a small row of its own. Parts hang from the
  pin or wire they join (an emitter resistor right under the emitter, a filter capacitor from its
  junction); parts in parallel stand side by side; an output connector faces back; a rail such as VCCA is a
  straight line above the row, its feed resistor lying at its left end and its capacitor hanging
  from it, the parts on it dropping straight up to it. A grid router wires the row and each block below as circuits: orthogonal
  wires around the symbols, T junctions only, a wire between any two pins, crossings straight
  through; each supply pin gets an upright supply symbol in the nearest free spot, and a net
  between the row and a block below gets net labels. `samples/blocks/wwvbfind2.blocks` generates
  the same netlist as the hand-drawn `wwvbfind2` (`wwvbfind2-gen.osprey`). A feedback
  loop is drawn as a person would: an inverter's feedback resistor above it, the return path
  (crystal, resistor) below with its capacitors hanging from it. Parts sit as close as a
  person's sheet has them (labels nearly touching, more room only where a supply symbol or
  net label goes between), sized by the names and values they actually show; supply symbols
  keep clear of parts' texts. `samples/schematics` holds common subcircuits generated and then
  redrawn by hand, and `osprey compare` scores a generated sheet against such a drawing.
  `test/bench-schematic.test.ts` does it for a folder of imported designs (`OSPREY_BENCH_DIR`,
  skipped without it): each one's netlist and blocks go to the generator, and the result is
  measured against the hand drawing (wire, bends, overlaps, block area, net labels).
- **Command line** (`npm run osprey -- …`, or `node scripts/osprey.mjs`): runs the design flow on
  `.osprey` files with no browser, for agents and scripts: `osprey x.osprey place route labels
  lcsc check cam assembly` runs the steps in order and saves the project in place (or `-o`).
  Steps: info, update, rules=, suggest, place, route, labels, lcsc, erc, drc, check, cam,
  assembly, eagle, and `osprey import x.sch x.brd`; each names the menu command it matches.
  `check` says whether a board is ready to order. See [Command line](#command-line).
- **Board text in Roboto**: the board view draws text from Roboto's outlines, bundled with
  Osprey, and CAM output plots the same outlines, so the screen shows exactly what is printed,
  on any computer. Size, alignment and rotation are Eagle's; a text's ratio makes it bolder
  where it asks for wider strokes than Roboto's own. (Eagle's vector font isn't used: it is
  Autodesk's design.) The schematic keeps the system's sans-serif.
- **One model, always consistent.** Each part and net is stored once. Deleting a part in
  either view removes it everywhere; board pad connections are derived from the schematic,
  so a schematic wire delete disconnects the pad on the board by itself.
- **Wires and traces follow** moved pins, pads, vias and wire ends (rubber-banding).
- **Airwires are computed** after every edit, as Eagle does, with each poured island connecting
  what it reaches. Across 152 real boards they are identical to the airwires Eagle saved for
  every net, except four nets with pours: three boards were saved with their pours unpoured, and
  one isn't explained yet. They're the shortest connections (a minimum spanning tree per net),
  recomputed live while a part is dragged. **Airwires by net** in the Layers panel shows or
  hides each net's airwires (**Hide supplies** hides GND, VCC and the like), to route signals
  without the clutter; a view choice, so DRC and CAM are unaffected.
- **Import** maps Eagle's model to Osprey's, keeps data Osprey doesn't model in a passthrough,
  and reports any disagreement between schematic and board. Verified on 152 real pairs: every
  net's derived pads match the pads Eagle stored.

Not yet: updating a project from a library, busses beyond wires, push-and-shove routing,
text on copper.

### Next

The goal is concept to orderable CAM and assembly files in under an hour: a block-by-block
description, checked, turned into a schematic, placed, routed and given JLCPCB parts.

1. **Subcircuits,** like standard cells: proven regulators, oscillators, buffers, preamps and
   conditioning, each drawn once by hand and reused. They are blocks (parts with one BLOCK
   attribute) in ordinary `.osprey` projects in the user directory's `subcircuits/`, not in
   a component library: a block is copied into a design, never linked, so editing the
   subcircuits project changes no design that used it. A block's ports are its labelled nets
   (VIN, OUT, RESET …) besides VCC and GND. Projects group blocks by function, a handful each;
   block names are unique across the folder (variants get their own: Regulator-78L05), so
   nothing needs `from=` and files can be split or merged freely. Same-named ports of blocks
   in one project join there (a project's own ERC may flag that); a copy takes only its
   block's wiring. The samples in `samples/subcircuits/` (0805 passives), mostly hand drawings
   from old designs: `power` (Regulator, PMOS-polarity, Boost-MAX17225, MOSFET-switch,
   Lowside-driver: FAN3227 and an N-MOSFET, Boost-TPS61021A from a battery, Wake-latch: a
   PNP that turns the boost on from the RTC or the timer), `mcu` (ATtiny412, Reset-button,
   ESP12F with its boot straps, I2C and UART headers), `clock` (20 MHz Oscillator,
   RTC-PCF85063A, Timer-TPL5010), `analog` (Divider, Inverting-amp, RC-lowpass,
   Peak-detector, Battery-monitor: a 10M/2.43M divider buffered to an ADC), `rf` (CE-amp,
   Tuned-amp, JFET-preamp, IF-amp, Colpitts-CC, Colpitts-CB), `audio` (LM386), `indicators`
   (LED). The Foodbeacon blocks (ESP12F, Boost-TPS61021A, Wake-latch, RTC, Timer,
   Battery-monitor) share VBATT, POWER_EN, INT, RST, ADC, SDA and SCL, so together they
   make the Foodbeacon again. A power pin joins the net of its name only when nothing is
   wired to it, as in Eagle, so a TPS61021A's VIN wired to VBATT leaves a VIN port alone. The command line's `copy` step copies one into a design and joins
   its ports to the design's nets (`osprey subcircuits` lists them). `connect` wires bare
   pins (an MCU's) to nets by name. Descriptions place one whole
   with `subcircuit Regulator VIN=VBAT`. A block can keep its board layout too: its footprints
   and copper in a layout group (the Foodbeacon blocks, Lowside-driver and IF-amp, from their
   routed boards). A copy brings the group along as one piece; Place moves and turns it
   whole, copper and all, and autoroute routes around it. Next: placing stored blocks among
   the generated ones rather than to their right.
2. **Library parts from a datasheet, a description or an existing library,** run by an
   agent through the command line (`osprey lib …`), written into the user directory:
   - **Existing libraries first:** Eagle libraries are plentiful (SparkFun, Adafruit, and the
     Eagle exports from SnapEDA, Ultra Librarian and SamacSys) and Osprey already imports
     `.lbr`. Search a collection of them for the part or package and copy it in (as **Copy
     from…** does), keeping the source and its license.
   - **By LCSC number:** fetch a part's EasyEDA symbol and footprint, whose pad layouts already
     match JLCPCB assembly (check EasyEDA's terms first).
   - **Generated:** the agent reads the datasheet (pinout table, package drawing) and writes a
     part description (name, MPN, LCSC number, package type and dimensions, pins with number,
     name, direction and gate). Osprey generates the footprint from IPC-7351 rules for common
     packages (chip passives, SOT-23/223, SOIC, TSSOP, QFN, DIP, headers; anything else lists
     its pads), the symbol from pin directions (power top and bottom, inputs left, outputs
     right; one symbol per gate plus a power gate) and the component's pin-to-pad map.
   - **Checks:** pin count matches pad count, every pin is mapped, no duplicate numbers, pitch
     and span as described, silkscreen clear of pads; a preview image to compare against the
     datasheet drawing before accepting.
3. **A ready-to-order check in the app:** ERC, DRC, unrouted connections, LCSC parts and
   silkscreen in one step, as the command line's `check` already does.

### Roadmap

Then, to take a board through manufacturing and assembly:

- **The command line over MCP** (Model Context Protocol), for a live link to the open project:
  the installed app can't listen on a port, so that link needs a desktop wrapper (Tauri or
  Electron, which would also give real file paths).
- **LCSC parts beyond 0603/0805 passives:** common transistors, regulators and op-amps.
- **Extended part notice:** the JLCPCB parts panel counts and names the Extended parts a board
  uses (each distinct one adds a setup fee; Basic parts don't), so one can be swapped for a
  Basic part before ordering, and shows how many distinct parts the BOM has.
- **Schematic generation, next:** design rules named in the description; updating an
  edited schematic from a changed description (adding and removing parts, keeping what was
  moved); each block on its own sheet.
- **Board text in placement:** Place moves board text (titles, dates) clear of the parts.
- **Label sizes:** an option to bring names up to a printable minimum (1 mm, say).
- **Multilayer boards** (4 and 6 layers, through vias). The model already handles any copper
  stack (`board.layers`, via spans, connectivity, DRC, airwires, pours and plotting per layer),
  but only two-layer boards are tested. Still to do: choose the layer count in a board setup
  (written to Eagle's layer setup on export); a default 4-layer CAM job with inner copper
  Gerbers and the layer order (check JLCPCB's naming and stack-up); L cycling through the
  layers (or 1–4 picking one); inner planes (a GND or VCC pour over a whole inner layer, through-hole
  pads joined by thermals, SMD pads by vias); inner-layer annular rings in DRC; showing or
  dimming inner layers; a 4-layer autoroute mode (GND on In1, power on In2, signals outside).
  Check against a real 4-layer Eagle board. Not planned: blind and buried vias.
- **Multiple schematic sheets:** imported sheets can already be viewed and edited, and nets
  join across sheets by name. Still to do: add, delete, rename (the description) and reorder
  sheets, with names in the sheet picker; move parts to another sheet; place a part's gates on
  different sheets; net labels that show which sheets a net also appears on; ERC warns about a
  net label whose net appears on no other sheet (likely a misspelled name). Schematic generation
  can put each block on its own sheet.

- **Design rules edited in place:** type a clearance, width or drill in the Design rules
  panel, without a `.dru` file.
- **Pours drop copper narrower than their width** (slivers between close pads and at the
  edge), as Eagle does.
- **Net classes:** set trace width, clearance and via drill per class (e.g. wider supplies),
  and which class a net is in.

Smaller:

- **Routing alignment guide:** show a faint line when the cursor lines up with a pad's row or
  column, and line up only with pads the route isn't connected to yet.
- **Open `.osprey` files from Explorer:** the installed app registers for them (file
  handlers), so double-clicking a project opens it in Osprey.

## Running

Requires Node.js 20+. The one runtime dependency is [clipper2-js](https://www.npmjs.com/package/clipper2-js)
(polygon clipping for pours). It declares Angular as a peer dependency without using it, so
`.npmrc` tells npm not to install peers.

Board text uses [Roboto](https://github.com/googlefonts/roboto-classic) (SIL Open Font
License, `src/scene/font-license.txt`), converted once to `src/scene/font-data.ts` by
`node scripts/build-font.mjs <roboto-latin-400-normal.woff>` (from the `@fontsource/roboto`
package); nothing is loaded at runtime.

```sh
npm install
npm run dev        # http://localhost:5173 — open a sample, or drop files on the canvas
npm test           # unit tests against the samples
npm run test:ui    # the editor driven in headless Chrome (test/ui; skipped without Chrome)
npm run samples    # regenerate samples/osprey/ from samples/eagle/ (after importer changes)
npm run typecheck
npm run build
npm run app        # build, serve it at http://localhost:4173 and open it (to install, below)
```

### Command line

`scripts/osprey.mjs` runs the design flow on files, with no browser: for agents, scripts and
batch runs. It bundles `src/cli/` for Node with Vite (into `node_modules/.cache`, again only
after a source changes), so there is nothing to build first.

```sh
npm run osprey -- board.osprey suggest place route labels lcsc check cam assembly
npm run osprey -- import x.sch x.brd -o x.osprey check
npm run osprey -- commands            # the steps, and the menu command each matches
```

Steps run in order on one loaded project, which is saved in place (or to `-o file`) if a step
changed it, and before `cam`, `assembly` or `eagle` write files from it. The run stops at the
first step that finds an error.

| Step | Does |
| --- | --- |
| `info` | parts, nets, blocks, board size, unrouted connections, LCSC coverage |
| `update` | update from the user directory's Osprey libraries (as opening in the app does) |
| `rules=<name.dru>` | load design rules from the user directory's `rules/`, or a file |
| `copy=<Block>[,<PORT>=<net>…][,<part>.value=<v>…][,from=<file>][,at=<x>:<y>][,as=<name>]` | copy a subcircuit into the schematic (below) |
| `connect=<part>.<pin>[,<part>.<pin>…],<net>` | wire bare pins to a net: a short labelled wire out of each (`U2.PA3` finds `PA3/EXTCLK`) |
| `suggest`, `place`, `route`, `labels`, `lcsc` | Suggest blocks, Place parts (`place=polish`: Polish placement; `place=quick`: a fast first pass, two runs and no routing to choose), Autoroute, Arrange labels, LCSC Assign (from the user directory's `parts/`) |
| `erc`, `drc` | the checks (DRC includes unrouted connections) |
| `drafting` | the schematic against the drafting rules ([docs/drafting-rules.md](docs/drafting-rules.md)), rule by rule; changes nothing |
| `check` | ready to order: ERC, DRC, LCSC numbers, labels on copper or each other; changes nothing |
| `cam[=<job.cam>]` | `x_CAM.zip`: the built-in job, or one from the user directory's `cam/` or a file; refuses (an error, nothing written) if the board has a short |
| `assembly[=tht]` | `x_BOM.csv` and `x_CPL.csv` (`=tht` adds through-hole parts) |
| `eagle` | `x.sch` and `x.brd` |

`osprey generate x.blocks [-o x.osprey] [<step>...]` draws a schematic from a block description
and saves the project (a board outline with the footprints parked beside it); the steps follow,
so `osprey generate x.blocks rules=oshpark-2layer.dru place route labels lcsc check` goes from
a description to a checked board. With errors in the description it writes nothing.

`osprey compare generated.osprey reference.osprey` measures two drawings of the same netlist
block by block: wire length, bends, overlaps (a text over another part or text, a net label
included), size, and how far parts are from where the reference has them (after moving the
whole block to fit). It is how the generator is checked against hand drawings
(`samples/schematics/subcircuits-hand.osprey`, `samples/osprey/wwvbfind2.osprey`).

`osprey subcircuits [x.osprey] [--json]` lists the blocks of the user directory's
`subcircuits/` projects (or of one project): each one's ports, supplies and parts. The `copy`
step copies one into a design, as drawn, with its supply symbols: parts keep their names where
the design doesn't use them and take the next free number where it does; the block is renamed
the same way (LED, LED2). Each port given as `PORT=net` joins that net (or takes that name);
`C2.value=10u` sets a value (parts as the subcircuits project names them); `at=x:y` puts
the block's top-left corner there, else it goes right of what the sheet holds. For example
`osprey board.osprey copy=PMOS-polarity,VIN=VBAT copy=Regulator,VIN=VBAT,C2.value=10u`.
`connect` then wires the bare pins a block leaves (an MCU's) to nets by name, e.g.
`copy=Oscillator,CLK=CLKIN connect=U2.PA3,CLKIN`: a short wire out of each pin, away from
its symbol, with the net's label. A pin already on a net, or a name matching two pins, is an
error (name the gate: `U3.A.O`).

A block whose footprints are in a layout group (see [format](docs/format.md), layout groups)
is copied with its board layout: the footprints as arranged there and the group's traces and
vias, on the nets its ports joined, as a new group left of everything on the board. `place`
then moves and turns each group as one piece, copper and all, and `route` adds the rest
around it (its ground vias and pads stay as routed). The pours a group relied on are the
design's own, from `route`.

#### Block descriptions

A block description is plain text, one item per line (`#` starts a comment):

```
design wwvbfind2                     # the project's name (default: the file's)
use ../osprey/wwvbfind2.osprey       # more libraries: .ospreylib, .lbr, or a project's library
supply GND supply2/GND               # a supply net and the symbol drawn at its pins
block Oscillator                     # what follows is in this block (a path: MCU/Filter)
U2  madhu/NL27WZ14                   # a part: name, component, then value, variant, key=value
R11 madhu/RESISTOR 1M 0805-RES
net: U2.A.I R11.1 X1.1               # a net, unnamed (N$…) or named (net CLK: …)
net CLK: U2.B.O U1.PA3               # a named net in two blocks connects them
GND: C9.2 C10.2                      # pins on a supply
nc: U1.PA2                           # pins left unconnected on purpose
flow: Input -> Amp, Bias -> MCU      # placement hint: the signal path's stages (blocks) in order
short: Q1.G TANK CLK                 # placement hint: nets (or part pins) to keep short
subcircuit Regulator VIN=VBAT C2.value=10u   # a stored block, copied as drawn (below)
```

Components come from the `use` files, then the user directory's libraries, by id
(`madhu/RESISTOR`) or by name when only one library has it. A part's variant is its package;
a component with several needs one (the check lists them). Pins are `part.pin` or
`part.gate.pin`; `PA3` finds `PA3/EXTCLK`. Power pins named like a supply (`GND`, `VCC`) join
it unless listed elsewhere. Parts are drawn left to right in the order listed.

`subcircuit <Block> [PORT=net …] [part.value=v …] [from=<file>]` puts a stored block (a
subcircuit, from the user directory's `subcircuits/`, or a `use`d project named by `from=`)
in the current block, as it was drawn by hand; the rest is generated, then the stored blocks are
copied in to the right. Each port joins the net it names (a one-pin net in the description, such
as `net CLKIN: U1.PA3`, is drawn as a labelled stub that the port's label joins). Alone in its
block, the copy takes the block's name; beside parts or other subcircuits, a sub-block
(`Power/Regulator`). Unknown blocks, ports and parts are errors.

Options: `--out <dir>` for CAM, assembly and Eagle files (default: beside the project);
`--userdir <dir>` (or `OSPREY_USERDIR`) for the user directory, a folder with `libraries/`,
`rules/`, `cam/` and `parts/` as the app keeps (without one, `lcsc` has no parts table); `--json` prints one object with each step's summary and
problems (severity, kind, message, place); `--strict` makes warnings fail; `--dry-run` doesn't
save. Exit status: 0 all steps OK, 1 a step found problems, 2 bad usage or an unreadable file.

### Driving the app

`scripts/drive.mjs` runs the app in headless Chrome (or Edge; `CHROME_PATH` picks one) over the
DevTools protocol, against a dev server it starts: open a sample, switch views, click at world
coordinates in mm, press keys, type into inspector fields, click buttons, take screenshots. A
dev-only `window.__osprey` hook (end of `src/main.ts`) gives the project and the editor's
state (view, mode, selection, status, undo, DRC), so checks read state rather than pixels.
The UI tests use it, and so can you:

```sh
npm run drive -- open:wwvbfind.osprey/board click:4.1,8.83 key:r state shot:out.png
```

The steps are listed at the top of the script. Errors the page logs are printed at the end.

### As an installed app (no server)

Osprey can be installed as a progressive web app, which then runs in its own window with no
server: a service worker (`sw.js`, written by `vite.config.ts` at build time) caches every file
of the build. To install:

1. `npm run app` (builds, then serves `dist/` at http://localhost:4173 and opens it in the browser).
2. In Chrome or Edge, click the install icon at the right of the address bar (or menu → *Cast,
   save and share* → *Install page as app*). Osprey gets a Start menu entry and its own window.
3. Stop the server (Ctrl+C). The installed app keeps working.

To update an installed app, run `npm run app` again (same port: the app is tied to
`localhost:4173`), and reopen it once it has loaded; the new build takes over the next time it
starts. The icons (an osprey in flight, dark on yellow) are drawn by `npm run icons`
(`scripts/build-icons.mjs`, into `public/`); the native app's are made from them with
`npx tauri icon public/icon-512.png` (then delete the `android/`, `ios/` and `Square*`/`StoreLogo`
files it adds). Touch `src-tauri/build.rs` before the next native build, or Cargo keeps the old
icon in the executable.

Opening `dist/index.html` straight from disk doesn't work: browsers don't run module scripts
from `file://`.

### As a native Windows app

The same build runs in a native window through [Tauri](https://tauri.app) (`src-tauri/`), as
one executable of about 9 MB that uses Windows' own WebView2. The PWA stays as it is for other
machines; inside the native app the service worker isn't used. It needs the Rust toolchain
(rustup, MSVC) and the Visual Studio Build Tools' C++ workload:

```sh
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--quiet --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install --id Rustlang.Rustup -e
```

Then `npm run native` builds `src-tauri/target/release/osprey.exe` and its installers (NSIS and
MSI, in `src-tauri/target/release/bundle/`); `npm run native -- --no-bundle` builds only the
executable. `npm run native:dev` opens the native window on the dev server, reloading on
changes. The first build compiles Tauri (a few minutes); later ones are quick.

In the native app the user directory is a folder chosen with the Windows folder dialog and kept
as a path: it is ready on every start, with nothing to reconnect (the browser asks for
permission again after each reload). The app reaches it through a few commands of its own in
`src-tauri/src/lib.rs` (list, read, write, make a folder, pick a folder), used by
`src/app/native.ts` behind the same handles as the browser's.

Opening and saving use Windows' own dialogs too, with real paths: the title bar shows the
project's folder, Save as and Eagle export start beside the project, Open recent keeps paths,
and a saved project's CAM and assembly files go into its folder with no dialog (as the command
line puts them). The installer registers `.osprey` files: double-clicking one opens it in
Osprey (`osprey.exe x.osprey` does the same).

The app opens the sample last opened, or the `TA7358A` Osprey project, by default; open your
own files from the File menu (or drop them on the canvas). Any file in `samples/` can be opened by URL,
e.g. `http://localhost:5173/#TA7358A.osprey`, or `#TA7358A.osprey/board` for the board view.

To also check import, airwires and export against a folder of your own Eagle designs (every
`.sch` with a `.brd` of the same name), point `OSPREY_CORPUS` at it:

```sh
OSPREY_CORPUS=~/designs npx vitest run -t corpus
```

### Updating the JLCPCB parts table

The JLCPCB parts panel and the command line's `lcsc` step assign LCSC numbers from the
parts tables in the user directory's `parts/` folder; nothing is built into the app. The sample
table, `samples/parts/lcsc-passives.json` (what **Add the samples** copies in), holds the 0603
and 0805 chip resistors and MLCCs that are JLCPCB Basic or preferred parts in stock. It comes
from `jlcpcb-components-basic-preferred.csv` of
[CDFER/jlcpcb-parts-database](https://github.com/CDFER/jlcpcb-parts-database) (MIT license),
which is rebuilt daily from JLCPCB's stock. The CSV itself isn't kept in the repo: the table is
all the app needs.

To bring your own table up to date, write it straight into the user directory (the app reads it
again when the folder changes, or on the next start):
```sh
node scripts/build-lcsc.mjs https://cdfer.github.io/jlcpcb-parts-database/jlcpcb-components-basic-preferred.csv <user directory>/parts/lcsc-passives.json
```
It prints how many resistors and capacitors it kept. A downloaded copy of the CSV works too (keep
downloads in `data/`, which git ignores).

To update the sample in the repo:

1. Run the script without an output path; it writes `samples/parts/lcsc-passives.json`.
2. Run `npm test` (the tests use the sample: the LCSC tests check choices such as the Basic 10k
   0805, C17414) and look over `git diff samples/parts/lcsc-passives.json`: stock counts change
   every day, part numbers rarely.
3. Commit the table.

To cover more (other packages, inductors, ferrite beads), change the filters in
`scripts/build-lcsc.mjs` and the matching in `src/model/lcsc.ts`.

### Controls

| Action | Input |
| --- | --- |
| Select / add / toggle | Click / Shift-click / Ctrl-click |
| Box select | Drag on empty space (left-to-right: inside, right-to-left: crossing) |
| Move | Drag a selected object, or `M` then click to place (right-click or Esc cancels) |
| Rotate 90° | `R` (Shift+R clockwise), also while moving |
| Flip to other side (board) / mirror (schematic) | `F`, also while moving |
| Delete | Del / Backspace |
| Copy / cut / paste (schematic; vias on the board) | Ctrl+C / Ctrl+X / Ctrl+V; click places the paste, `R`/`F` while floating, Esc cancels |
| Copper layer for Route and Pour (board) | Layer selector in the toolbar, or `L` |
| Draw a pour (board) | Pour button; click corners, click the first corner / double-click / Enter closes, `L` layer, `/` any angle, Esc cancels |
| Place vias (board) | Via button; click places one (net from the copper under it), Shift+click ignores clearance, Esc or right-click stops |
| Edit a pour's outline (board) | Select it; drag a corner, drag an edge's middle to add a corner, click a corner then Del to remove it |
| Stretch a drawing line, e.g. resize the board outline | Select the line; drag a handle on its end (lines meeting there follow) |
| Show / hide pour fill (board) | `P`, or the pour fill checkbox in the Layers panel |
| Put the selected parts in a block | `B`, type a name or path (`rx/frontend`), Enter; empty takes them out |
| Show / hide block outlines | Shift+B, or the blocks checkbox in the Layers panel |
| Design-rule check (board) | Design rules panel: Check; Load rules… for one in the user directory's `rules/`, or a `.dru` file; click a problem to mark it on the board, again to unmark it |
| Route traces (board) | `W` or the Route button; click a pad, via or trace end to start, click adds corners, `L` changes layer (adds a via), `/` flips the bend, Shift+click / Shift+L place a leg or via that breaks clearance; ends on copper of the same net, or with a double click, Esc or right-click; Esc again stops |
| Draw wires (schematic) | `W` or the Wire button; click to start, click adds a corner, `/` flips the bend; a wire ends on a pin or wire, or with a double click, Esc or right-click; Esc again stops |
| Add part (schematic) | `A` to search, choose a component, Place (or Enter); click places each gate, `R`/`F` while placing, Esc or right-click stops |
| Edit name / net name, value | `N`, `V` (Enter applies, Esc cancels) |
| Fine grid while moving | Hold Alt |
| Undo / redo | Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z), or the toolbar icons |
| Save / save as | Ctrl+S / Ctrl+Shift+S |
| New project / open project | Ctrl+N / Ctrl+O |
| Command palette | Ctrl+Shift+P or F1 |
| Open a menu | Alt + its first letter (Alt+F: File); arrows, Enter, Esc inside |
| List the shortcuts | `?` (Help ▸ Shortcuts) |
| Pan | Right- or middle-drag, or Space + drag |
| Zoom | Mouse wheel (about the cursor) |
| Fit | Home |
| Select all / clear | Ctrl+A / Esc |
| Switch schematic / board | Tab, or the toolbar toggle |

## Layout

- `docs/format.md`: the `.osprey` project format
- `docs/drafting-rules.md`: the schematic drafting rules, which the `drafting` step checks
- `samples/osprey/`: native sample projects (`.osprey`), kept equal to imports of the Eagle samples
- `samples/eagle/`: sample Eagle files (`.sch`, `.brd`, `.lbr`)
- `samples/blocks/`: block descriptions (`wwvbfind2.blocks`, the netlist of `wwvbfind2`)
- `src/model/`: the native project model (`types.ts`), `.osprey` reading and writing
  (`file.ts`), Eagle import and export (`import-eagle.ts`, `export-eagle.ts`, `passthrough.ts`, `layers.ts`), derived facts
  such as net pads (`derive.ts`), geometry (`geometry.ts`), the ratsnest (`ratsnest.ts`), design
  rules (`rules.ts`), board copper as geometry (`copper.ts`), poured copper (`pour.ts`) and the
  design-rule check (`drc.ts`)
- `src/eagle/`: Eagle XML parser and writer (`parse.ts`, `types.ts`), used by import and export
- `src/edit/`: undoable operations and history (`ops.ts`), move/rotate/mirror with
  rubber-banding (`transform.ts`), delete (`delete.ts`), property edits (`properties.ts`) and
  adding parts (`place.ts`), wires, which join nets (`wire.ts`), pours (`pours.ts`), copy and paste (`clipboard.ts`),
  routing traces (`route.ts`, with `walkaround.ts` finding paths around obstacles) and loading
  design rules (`rules.ts`)
- `src/scene/`: turns the model into drawable primitives in world space (mm, y-up), each tagged
  with its **owner**, the selectable object: `schematic.ts`, `board.ts`, `library.ts`, with
  shared `builder.ts` (graphics, pads, text) and `symbol.ts` (symbols and pins)
- `src/view/`: Canvas2D renderer, viewport, hit testing, layer palette and fill patterns
- `src/project/consistency.ts`: schematic/board consistency check, used to report on imports
- `src/app/`: selection, the editor (commands, move sessions, history), file open/save, the
  command list (`commands.ts`) with the menu bar (`menus.ts`) and command palette (`palette.ts`),
  and the user directory (`userdir.ts`)
- `src/gen/`: schematic generation: block descriptions parsed, resolved and checked
  (`description.ts`), drawn (`layout.ts`), and checked against the drafting rules (`drafting.ts`)
- `src/cli/`: the command line: its steps (`steps.ts`, no Node or DOM) and the Node entry
  (`main.ts`), run by `scripts/osprey.mjs`
- `src/main.ts`: application shell (panels, file handling, pointer and keyboard)
- `test/`: Vitest suites

## Design notes

- **Owners are the nouns.** Every primitive belongs to one owner (a gate, a footprint, a wire,
  a trace, a via, …). Picking and box selection resolve to owners; commands act on their targets.
- **One source of truth.** Schematic and board share one model; what Eagle stores twice
  (parts, libraries, board pad connections) is stored once or derived.
- **Coordinates** are millimetres, y-up, end to end; only the renderer flips to screen space.
- **Edits** are lists of small operations on the model that know how to revert; undo is
  checked against the saved `.osprey` text.
- **Eagle rules reproduced:** `MRθ` means rotate by θ, then mirror (verified against 1,100+
  routed pad connections on real boards); text is kept readable (turned 180° with alignment
  flipped unless it has the spin flag); mirrored schematic text is drawn unmirrored;
  bottom-side parts swap paired layers; automatic pad and via diameters come from the design
  rules; generated values (`74*151` + LS + D → `74LS151D`); implicit power pins.
