# Osprey schematic drafting rules

Ten general rules, distilled from the specific ones worked out on transistor stages,
oscillators, op-amps, regulators and MCU support. The specific rules are kept at the end as
worked examples, each pointing to the general rules it follows from. Grid steps are 0.1 in.

The drafting check (`src/gen/drafting.ts`, the command line's `drafting` step) measures a
sheet against these rules and reports each issue with the rule's number. It checks the rules
that geometry decides: 1 (grid, junctions, pins touching), 3 (supply symbols' direction, parts
on a supply the right way up), 4 (a part on a supply stands), 5 (zig-zag connections, parts in
parallel side by side, parts on one supply level), 7 (supply stubs, one symbol per supply per
block), 8 (crossings, wires that read as connected), 9 (op-amp inputs, devices turned), 10
(text over wires, symbols or text, and text nearer another part) and 11 (matched pairs level
and facing the right way). Rule 2 (flow), the rest of rule 5 and rule 6 need to know what each
part does, and aren't checked yet.

## General rules

**1. Grid and junctions.** Everything is on the grid. Wires are horizontal or vertical. Wires
join only in T's, with a dot; never four ways. Keep at least one grid of wire between any two
junctions, bends or pin ends, so every connection has room to land (for example, the two T's
on a bias divider, or the output tap between a load and a collector).

**2. Signal flows left to right.** Inputs, and parts that take an input's place (an
oscillator's tank), are on the left; outputs are on the right. Negative feedback flows right to
left, above the forward path. Positive feedback, when it is separate, flows right to left
below. With several feedback paths, the one that starts farther back goes higher, so their
wires don't cross.

**3. Potential falls from top to bottom.** Supply on top, ground at the bottom. A stage is a
vertical column of current: supply, load, device, emitter or source parts, ground. PNP and
P-channel stages are the same, flipped vertically. Bipolar transistors, JFETs and MOSFETs are
treated alike. A transistor turns so that the terminal the signal enters faces left. Into the
base (common emitter or collector): base on the left. Into the emitter (common base): emitter
on the left, collector on the right, base pointing down. In a feedback path the flow reverses,
so the emitter can be on the right (a log converter).

**4. Series lies down, shunt stands up.** A part in the signal path lies horizontal. A part
going to a supply or to ground stands vertical. A part in series with a shunt part stands in
that part's column (for example, a blocking capacitor above its inductor).

**5. Align by function.** A part lines up with the pin it serves (an emitter resistor under
the emitter). Parts in parallel stand side by side with the same top and bottom. Parts whose
ends are on the same rails share the same rows (bias resistors level with the collector and
emitter loads). Support parts go beside the pins they serve, on that side of the device
(decoupling at the supply pin, reset and crystal at their pins).

**6. Leave room for what joins.** Leave space beside a column for parallel parts (a bypass
capacitor), and between parts for the wires that connect to them.

**7. Rails and supply symbols.** Within a group (a stage, or one support function such as
reset or the crystal), parts on the same supply join by a rail and share one symbol; two or
three stages may share rails, by design choice. A symbol sits on a straight stretch of rail,
never at a corner or an existing T. It always hangs from a straight vertical wire at least one
grid long: up for a positive supply, down for ground.

**8. Avoid crossings.** If a wire would cross another, move a part instead: a gain resistor to
ground goes in the feedback row, left of the inverting input's node, rather than crossing the
input wire. A crossing that can't be avoided goes straight through, never at a pin or
junction.

**9. Devices keep their symbols.** IC and op-amp symbols aren't rotated, and their pins stay
where the library puts them. An op-amp's inverting input is above the non-inverting input.
Connectors are at the edges: inputs on the left with their pins facing right, outputs on the
right with their pins facing left.

**10. Text stays with its part.** A part's name and value are beside it, on the outside, away
from the device it serves (bias resistors on the left, loads on the right). A device's name
goes at a clear corner (an op-amp's lower right). Text never overlaps wires or other text.

**11. Symmetric circuits are drawn symmetric.** Matched pairs are mirrored about a vertical
centre line, so their partner parts line up across it. In a long-tailed pair, the emitters
point toward each other and the tail hangs from the centre. In a current mirror, the
emitters point away from each other and the bases face each other, joined across the centre.
*(added)* The diode-connected side's collector-to-base wire runs to the centre of the base
wire. Stacked mirrors and pairs (a pair with a mirror load) share their columns. A push-pull
stage stacks vertically: NPN above PNP, with the emitters meeting at the output.

## Worked examples

Each item names the general rules it follows from.

**Common-emitter and common-collector stages** (2, 3, 4, 5, 6, 7, 10)
- The signal comes in from the left, through a horizontal coupling capacitor.
- The bias divider is one column left of the transistor. The base wire (preferred on top,
  not critical) and the input join it at two T's one grid apart. A single resistor from VCC
  to the base follows the same rules.
- The emitter resistor stands under the emitter, with a bypass capacitor beside it, same top
  and bottom. The collector load is the same, above the collector (a tuned load: L and C side
  by side).
- Collector-to-base feedback lies horizontal, above the transistor and below the VCC line.
- The output leaves to the right through a horizontal capacitor, from a T on the collector
  wire (or the emitter wire for a follower), or from the far side of a parallel load.

**Common-base stage** (2, 3, 4, 5)
- The signal is coupled in from the left, horizontally, into the emitter. The emitter bias
  stands vertical at the emitter's node, and the collector load stands vertical at the
  collector's node. The base points down to ground (or to a bypassed bias network).
- Log converter: the transistor sits in the op-amp's feedback row, collector at the inverting
  input's side, emitter on the right at the output, base down to ground.

**Colpitts oscillator** (2, 4, 5)
- The two oscillator capacitors form a column left of the emitter resistor: the top one joins
  the base wire, the tap is wired across to the emitter, and the bottom one goes to the ground
  rail. That stack is the feedback path.
- The inductor with its series blocking capacitor takes the input's place at the far left,
  both in one column, and joins the divider's lower T.
- The output comes from the collector (with a load) or the emitter, by design choice. From
  the emitter, its T is above the feedback T.

**Op-amp circuits** (2, 4, 5, 8, 9)
- Feedback is above the op-amp. Parallel feedback parts (R with C) stack above the op-amp with
  the same ends, sharing the vertical wires.
- Wien bridge: the series RC runs right to left below the op-amp to the + input, and the
  parallel RC hangs below the + node.
- Sallen-Key: the signal runs along the + input's row (R1, R2, + pin) and C2 drops straight
  to ground. C1 runs along the top row, from the node between R1 and R2. The op-amp's own
  feedback is in the row below that.

**Regulator** (2, 4, 5, 7, 9)
- The input connector is at the left, with a protection diode lying horizontal in the input
  line. The input and output capacitors are aligned on one ground rail, which also takes the
  regulator's and the connector's ground. The output rises to a supply symbol.

**MCU support** (4, 5, 7)
- Decoupling capacitor beside the supply pin. Reset: a column with the pull-up above the node
  and the button below. Crystal: lies across, with a load capacitor below each end on one
  ground rail. The pin that's higher on the device gets the wire that reaches farther out, so
  the wires don't cross.
- I2C pull-ups are aligned on one VCC rail between the MCU and the header.

## Still open

These choices are drawn one way above, and haven't been confirmed:

- The I2C pull-ups: is one unavoidable straight crossing acceptable, or should those nets use
  labels instead?
- A decoupling capacitor's ground: its own local symbol (as drawn), or wired to the IC's
  ground?
- One ground symbol per support group, or one rail for a whole MCU block?
- Should library symbols be checked against a pin-placement rule (inputs left, outputs right,
  power top, ground bottom)?
