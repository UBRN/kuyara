# ADR 0025: The garment board composition rule

Status: Accepted (2026-09-04)

Implementation: the rule and both parameter presets live in
`apps/mobile/src/garment-art/`; Today and recommendation detail render
their respective presets. The rule's parameters, reference implementation and rendered
evidence are described in
[`design/garment-board.md`](../design/garment-board.md); this ADR records the decision
and its consequences.

Provides the slot-list-to-placement rule required by
[ADR 0021](0021-direction-e-a-visual-first-design-language.md).

Defines the garment-board boundaries in
[`design-language.md`](../design/design-language.md) Law 6.

## Context

ADR 0021 made the garment composition Today's hero and then recorded, against itself,
that it did not contain the rule that produces one: *"Every board in the spike is
hand-placed per outfit. A rule that takes a slot list and produces a placement, for
two-piece, one-piece and five-piece looks, is unbuilt."* The spike had exactly one
board, five hand-tuned percentages, repeated unchanged on every screen it appeared on.

It recorded a second obstacle in the same list. Equal layout boxes do not produce equal
perceived size, because silhouette paths fill different proportions of their viewBox:
one fills 53% of its width and another 31%. Measured on the spike's own symbols, those
are `g-long` at 0.531 and `g-trousers` at 0.312. The spike's two anchors were set to the
same container width and did not read as a pair. A pair reads as one outfit when its
drawings share one proportion grid and one scale, which section 1 decides.

The recommendation composer emits five shapes of slot list, and no others: a body core
that is either `primary_top` plus `bottom` or a lone `one_piece`, an optional
`mid_layer`, an optional `outer_layer`, and a mandatory `footwear`. Two pieces to five.

The board draws those five and nothing else. An outfit may also be finished with a hat, a
scarf, gloves or an umbrella; the geometry here is fixed to the body, and a sixth anchor
for a piece that hangs off none of the others would reopen every measurement below. Those
accessories appear as their own row on the recommendation detail and as caption-sized
badges under the Today card instead.

## Decision

Adopt the composition rule specified in
[`design/garment-board.md`](../design/garment-board.md). Its load-bearing choices:

### 1. Every piece is drawn at one shared scale, read from its own drawn bounds

Every asset declares the extent of the mark itself: `getBBox()` for a silhouette, the
alpha bounding box for the shipped category glyphs, the same measurement for any future
illustration, catalogue image or Closet photograph. The board never reads a container.

Every piece but the footwear is drawn at **one scale**, in stage width per drawing unit: the
core's widest piece stands at its width cap and every other piece, the bottom and the layers
included, takes the same scale. The top and the bottom therefore keep the proportion their
drawings give them, as they lie on a table: a trouser or jean waist is narrower than the shirt
above it, a knee skirt is shorter than trousers, shorts are short, and no bottom reads as a
separate, larger object. The drawings carry the proportion, so every drawing is drawn on one
proportion grid of the shared 64-unit viewBox, and artwork that replaces a drawing declares its
bounds on that grid.

Sizing each anchor to an equal drawn area is a red line: it drew every bottom 1.24 to 1.60 times
larger per drawing unit than its top, so a jean waist stood a fifth wider than the shirt over it
and the outfit no longer read as one.

The metric is the **bounding box and not the ink**, deliberately. ADR 0021 §1 makes the
silhouette a replaceable slot, and a line drawing replaced by a photograph gains roughly
three times the ink at the same size. An ink-based metric would re-break every layout the
first time the artwork improved.

### 2. A four-step ladder, with footwear as a stated exception

Anchors 1.00, `outer_layer` 0.95, `mid_layer` 0.90, as weights on the shared scale. A layer is
drawn a notch under its own size, so the core stays the anchor while a coat over a shirt draws
at least as wide as the shirt: a jacket is never drawn smaller than what it is worn over. The
layers' widest piece is capped at 0.26 of the stage, which a layer reaches only over a narrow
top. **Footwear stands on the shared scale at 0.36 of its drawn size**, because a shoe drawing is
authored at 44/13 of its length on the garment grid, so the painting's fixed modelling reads on
it. Read from the shoe's own drawing, never from the top's sleeves, a pair of low shoes stands
0.71 of a woman's top's body wide and 0.74 of a man's, as a pair of shoes beside a folded shirt
does, and a boot, as long as a shoe, stands at most 0.48 of the top's height.

**A board draws its footwear as a pair**, the way a flat lay shows shoes: the near shoe
whole, the far one behind it, 0.30 of a shoe's length toward the toe and raised so the pair
stands exactly one shoe tall, each shoe 0.86 of the single shoe the shared scale sizes, with
the near heel 0.04 of a shoe behind the single shoe's. The pair is about 1.12 single shoes
wide and one tall, so its footprint stays near one shoe's. The composer reads the pair's
drawn bounds, so its centroid, side margins, drawn extent and stage see the pair; both shoes
share one shadow. A Closet tile, the type grid and a category glyph draw one shoe.

### 3. Every board lays the outfit out as worn

One parameter, the **clearance**, decides how close the pieces lie: the clear space kept
between neighbouring pieces, so that no piece covers any part of another.

**Every board but Today's primary stage, its tiles and the detail is the worn board, with no
piece touching another**, so an outfit reads as one
combination laid out flat, with every piece drawn whole. The body core is one column, the
bottom's waist just under the top's hem; the footwear stands just under the core's lowest
hem; the layers stack on a right rail, outer above mid, just clear of the core's side. The
pieces are drawn in the order the outfit is put on: top, bottom, one-piece, mid layer, outer
layer, footwear. Because no piece overlaps another, a collar, a waist, a sleeve and a sole
are always in view.

**Today's primary stage, its tiles and the detail are a flat lay**, the second layout family:
the stage on a cornerless band that reaches both screen edges, and the alternates, More ideas,
tomorrow's strip and the detail board on their garment plate. Every piece keeps its ladder size and the pieces lie side by side
in one shape for two to five pieces: the top upper left, the bottom beside it to the right and
lower, the footwear at the foot, and the layers fanned out to the top's left, outer layer
furthest left, so the board reads outside in from left to right. They cross as on a table,
stacked outer layer, mid layer, bottom, top, footwear. Each crossing closes only as far as two
limits allow: the pieces in front of a piece cover at most 30% of its drawn box, and none covers
a collar, a waist or a sleeve end, so a collar, a waist, a sleeve and a sole stay whole in this
family too. One scale fits the flat lay to the band, the tile or the detail column, the core's widest piece
at most 168 points, and on the detail never larger than the detail preset draws it. The geometry is [`garment-board.md`](../design/garment-board.md) section 10.

The detail draws its flat lay at most at the runway preset's 1.25; a piece leaving Today's band
for the detail starts where the band drew it, at the band's size, and travels to its place on
the detail's flat lay in the same stacking. No name
is drawn on a board: the detail names its pieces in a row of buttons under the board
([ADR 0026](0026-the-recommendation-detail-surface.md) section 2).

Every piece on every board casts a soft shadow on its plane: its own drawn shape, blurred
and dropped down, in the plane's colour moved down in OKLCH lightness. It reads only the
painting's alpha, so it follows any drawing that declares its drawn bounds. On a worn board it
falls on the plane, never on another piece; on the flat lay it also falls on the piece
under it. The parameters are in
[`garment-board.md`](../design/garment-board.md) section 9.

### 4. The stage's height is derived from the composition

A one-piece look and a five-piece look cannot fill the same box. A dress tall enough to
span a two-anchor core would be drawn 0.55 of the stage width, which no width cap allows,
so a fixed stage yields either a squashed one-piece or an empty band. The stage height is
therefore insets plus the composition's envelope, clamped to 0.66 to 1.14 times the stage
width; an envelope too tall for the ceiling, or too wide for the side margins, is scaled down
once, uniformly, to fit it.
Today's primary stage and its tiles fit the flat lay, trimmed to its drawn extent, to the band
or the tile and are the fitted flat lay plus its vertical margin, 52 points on the band and 32
on a tile, within the same clamp
([`garment-board.md`](../design/garment-board.md) section 10).

This is accepted **for now, and is the rule's most reversible part**. It means Today's
copy sits at a different vertical position depending on how many pieces the outfit has.
If native validation shows the jump between outfits is distracting, this is the decision
to revisit; nothing else in the rule depends on the height varying.

It adds no plane. Law 3 already states the condition-tinted stage is not a fourth plane,
and a variable height does not change that.

### 5. The composition is placed by its ink centroid

The finished group is positioned once, so its area-weighted centre lands at 0.47 of the
stage width, clamped away from the edges. Placing by bounding box was tried and rejected
on measurement: a two-piece dress-and-sandals board then put 4.8% of its ink in the right
half, against 23.3% under centroid placement.

### 6. The silhouette vocabulary covers the catalogue, in each cut

Every outfit-eligible catalogue type is drawn once for each cut it is worn in: 46 women's
drawings and 37 men's, all 46 types for women and the 37 both catalogues carry for men, on one
proportion grid. A piece is drawn in the cut of the profile's catalogue, never one drawing for
both, and no drawing serves two types: the overshirt, sweatshirt, fleece, track pants, long
skirt, knit dress and weather boot each have their own. A women's-only type keeps its women's
drawing in the men's cut, so a piece recorded under the other gender is still drawn. `dress`
and `jumpsuit` are required because a one-piece look cannot otherwise be drawn.

The eight catalogue accessories, `beanie`, `brimmed_hat`, `cap`, `balaclava`, `scarf`,
`neck_gaiter`, `gloves` and `umbrella`, are drawn the same way: a women's and a men's drawing
each, and no drawing serves two of them, so 99 drawings cover all 54 catalogue types. They are
drawn on the Closet and Profile surfaces, the recommendation detail (its finishing-touch rows
and the "Add an accessory" picker, [ADR 0026](0026-the-recommendation-detail-surface.md)
section 6) and Today badges. The garment board itself does not draw them, so taking an
accessory off or adding one never changes the board.

### 7. Law 6 boundaries for board artwork

**The garment board is exempt from the icon size ladder.** Law 6 binds icon size to
adjacent text at 16/20/24/28. The board's pieces are the screen's subject, not
iconography, and are sized by this rule instead; at the five-piece metric a
`primary_top` is drawn roughly 82 points wide on a 349-point stage. Without this
carve-out the ladder reads as governing the hero.

**The `GarmentSlotGlyph` family includes per-type granularity.** The per-type silhouettes
are not a third icon family; they are the same bundled-artwork family at finer granularity,
with the six structural categories as its fallback tier. Both tiers use the silhouette
idiom. The small raster class carries an optical stroke for 20-to-28-point use, while the
large raster class uses the idiom-pure stroke above 32 points.

The approved Phase 6 vocabulary adds polo, turtleneck, blouse, bomber, leather jacket, coat, loafer and rain boot drawings. Every drawing is a rich fashion illustration inside its single ink-edge outline, cut as the garment falls (rounded shoulders, tapering sleeves with a slight bend, curved hems, trouser legs with a slight break, skirts and dresses that flare into draped folds, notched lapels, hoods with depth, quilted baffles, shoes on a last with toe spring, a heel, a welt and a sole, and brims in perspective) and built with the construction each garment really has and modelled by one light from the upper left: a graded surface, a form that turns at every edge, the rim that catches the light, the shadow each overlying part casts, sewn seams, standing hardware, quilt valleys, the glint of leather, nylon and rubber, folds and the cloth's weave, every tone derived from the garment's own colour. Each drawing declares the drawn bounds of its outlines, which this rule reads and the modelling never crosses, and the shared scale with its four-step ladder is retained. A runway board preset fits the composition to the free space while keeping that scale, that ladder and the worn placement.

## Consequences

- **A slot list is now sufficient to draw a board.** Ten slot lists covering every shape
  the composer can emit were generated and audited. Clipping 0 and overlap 0 on all ten
  worn boards (the flat lay, on Today's band, its tiles and the detail, keeps its own limits,
  garment-board.md section 10), and both anchors drawn at one scale on all ten.
- **The anchors keep their real proportion, not equal weight.** On the cut drawings trousers
  and jeans stand 1.30 to 1.59 of the top's height, a knee skirt 0.76, shorts 0.47 (women's)
  and 0.63 (men's), and every bottom is narrower than the top over it. Because the core's
  widest piece takes the cap, a narrow top (a women's tee, a tank) draws its whole outfit
  larger, so a tall women's look reaches Today's band ceiling and is drawn smaller to fit.
- **The six structural-category glyphs use the silhouette idiom.** Their 64-unit viewBox,
  1.9 stroke and round caps and joins put every glyph inside the silhouette set's ink
  range at 192 px; the worst pair among the six is 1.40× coverage and 1.37× box density.
  Repository PNGs at 24/48/72 px use an optical stroke of 3.75/64, about 1.4 px at 24 px,
  because the idiom-pure stroke renders at 0.6 pt at their 20-to-28-point display size.
  `assets/icons/garment/large/` provides 72/144/216 px rasters with the idiom-pure stroke
  for the Profile rail and Closet grid above 32 points. The canonical SVGs, `g-cat-*`
  generator symbols, export script and measurements remain with the composition-rule
  material outside the repository.
- **Six structural categories cannot separate `primary_top` from `mid_layer`.** Both fall
  back to `top`, so an all-fallback board draws the same shape twice at two sizes. This is
  a gap in the fallback tier's vocabulary, and it is not fixed by redrawing the six.
- **Today's vertical rhythm is a function of the outfit.** The app shell's content inset
  has to hold across the full 0.66 to 1.14 stage-height range.
- **The Balanced Horizon geometry remains unrepresented on Today.** ADR 0021 records this
  as an open problem with two attempts already spent. This rule does not solve it and
  deliberately leaves no room for an abstract mark inside the stage, which narrows the
  remaining options rather than widening them.

## Alternatives considered

**Size each anchor to an equal drawn area.** Rejected: the bottom's drawing is narrower and
taller than the top's, so equal area drew it 1.24 to 1.60 times larger per drawing unit than the
top, and the bottom read as a separate, larger object instead of the bottom of that outfit.

**Size by ink area instead of the bounding box.** It is the better proxy for perceived
weight. Rejected because it
couples the layout to the art style and breaks ADR 0021 §1's replaceability: the slot is
meant to accept richer illustration, catalogue artwork or a user photograph without a
redesign, and each of those changes the ink dramatically at identical size.

**An open board on the detail, with a caption under every piece.** Rejected: it drew the
same outfit two ways, separate pieces in boxes on the detail and a worn combination on
Today, and needed two placement families (column and rail, and a stagger for an outfit
without layers) because an open rail holding one small shoe read as an empty column. The
names moved under the board instead.

**Names on the board joined to their pieces by leader lines.** Rejected: they crowd on a
narrow screen and at large text sizes.

**A single shoe on the boards, or a pair standing side by side.** Rejected: one shoe does
not read as a flat lay, and an aligned pair reads as a catalogue and takes more room.

**A fixed stage height.** Rejected on the arithmetic in decision 4, and revisitable there
if native validation disagrees.

**Keep hand-placing boards.** The status quo. Rejected because it does not survive
contact with the composer: it produces one outfit's coordinates, and the composer emits
five shapes of slot list from a 46-type outfit catalogue.

## Out of scope

- The garment rendering architecture. ADR 0021 puts it out of scope and it stays out.
- Per-type production artwork. These are MVP silhouettes.
- Everything on Today outside the stage: the archetype name, the rationale, provenance,
  the alternates row.
- Motion. ADR 0021 §10 sanctions a gentle entrance of the pieces; this rule fixes where
  they come to rest, not how they arrive.
- Whether the board is reachable by assistive technology as one image or as parts.
- Any production code change.
