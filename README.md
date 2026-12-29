# Transmission Line Builder (prototype)

A browser-based 3D sandbox for building electrical transmission lines on real
Philippine terrain. You place towers, string sagging three-phase conductors and
energise the grid from power plants. The construction workflow is
city-builder style.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production bundle in dist/
```

On Windows you can also double-click `Start Transmission Line Builder.bat`. See
[HOW TO RUN.md](HOW%20TO%20RUN.md) for a full walkthrough.

## Deploy

The included `Dockerfile` builds the site and serves it with nginx on port 80.
It is ready for Northflank or any Docker host:

```bash
docker build -t transmission-line-builder .
docker run -p 8080:80 transmission-line-builder   # http://localhost:8080
```

Step-by-step GitHub + Northflank instructions are in [DEPLOY.md](DEPLOY.md).

## Accounts (trial)

People can sign in with Google to continue their projects on another device. Without an
account the app works as before, with everything saved in the browser.

- `src/core/cloud.ts` keeps the browser and the account in step. The browser stays the working
  copy; when a project changed on two devices, the person chooses and the other version is kept.
- `worker/` is the online part (Cloudflare Worker + D1 database). It checks Google's signed
  proof itself, so only the Client ID is needed and there is no secret in this repository.
- `npm run trial` runs the app with a local stand-in for the online part, on port 5173.
- A site without the online part (the Docker image, `npm run dev`) does not show the button.
- `src/ui/Privacy.tsx` says what is stored. Change it together with the code.

## Technical plan

| Concern | Choice | Why |
|---|---|---|
| Map + terrain | **MapLibre GL JS 5** with `raster-dem` terrain | Free, open; streams tiles at every zoom (LOD for terrain is built in) |
| Elevation data | AWS / Mapzen **Terrarium** tiles (z ≤ 15, includes bathymetry) | Global, keyless; the sign of the elevation tells land from sea |
| Basemaps | Esri World Imagery (satellite), OpenStreetMap, OpenTopoMap + Esri labels | Switchable on the View tab |
| 3D | **Three.js** rendered *inside* MapLibre's WebGL context as a custom layer | Shares the depth buffer, so towers are occluded by hills correctly |
| UI | **React 18 + TypeScript**, **Zustand** store, **IBM Plex Sans** (bundled, OFL) | Plain React for HUD panels; the 3D layer subscribes to the store directly (no React re-render per frame) |
| Models | Procedural geometry (no external assets) | Every voltage class gets correctly proportioned towers; one merged, vertex-coloured mesh per model = 1 draw call |

React Three Fiber was considered. It doesn't fit, because the scene has to
live inside MapLibre's render loop and use its camera matrix. A plain
Three.js custom layer is simpler and faster there.

### Precision

The scene uses a **floating origin** near the camera, in metres
(x = east, y = north, z = up). Each frame, MapLibre's float64 mercator→clip
matrix is multiplied by `translate(origin) · scale(metre→mercator)` and used as
the projection. This keeps geometry jitter-free at street zoom anywhere in the
country.

## Architecture (the seven systems)

```
src/
  core/geo.ts               map bounds, PH territory polygon, mercator/ENU maths
  core/store.ts             game state, placement & link rules, auto-orientation, save/load
  catalog/voltages.ts       69/115/138/230/500 kV (+13.8 kV) classes: clearances, bundles, spans, catenary
  catalog/structures.ts     structure registry → add a tower type by adding one entry
  models/builder.ts         procedural kit: lattice bodies, crossarms, insulators, gantries
  conductors/catenary.ts    true catenary maths (sag, low point, wire length)
  conductors/spanWires.ts   attachment matching (circuits, phases, bundles, OPGW) + tube geometry
  conductors/wireMaterial.ts shader: wind sway, energised glow, power-flow pulses, stringing animation
  network/connectivity.ts   graph search: energised lines, circuit-km, angle checks
  network/profile.ts        plan and profile of a line: ground, wires, clearance, chainage
  network/crossings.ts      gaps to other lines, entered by hand or found within the project
  core/extensions.ts        body and leg extensions: how they are read, and how far they raise a tower
  core/lineDesign.ts        design values: hot / everyday / cold constants, clearances, tower types, crossing gaps
  core/criteria.ts          design criteria: sources, confirmed or assumed, weather cases, project record, wires
  core/wires.ts             the wire library: comparing, importing and exporting wires
  core/templates.ts         project templates, without anything that belongs to one project
  core/planning.ts          corridor stretches, areas, accepted findings and height rules, read from a file safely
  core/designSteps.ts       the design steps and what is still missing in each
  core/reports.ts           the report tables; ui/reports/ shows and prints them
  core/revisions.ts         named revisions and what differs between two of them (ui/revisionDb.ts stores them)
  core/sheetSets.ts         sheet sets, their issues, and what changed since (core/sheetLayouts.ts: paper and layouts)
  core/drawingRead.ts       DXF and shapefile import (dxfRead.ts, shpRead.ts); core/importSettings.ts keeps the settings
  core/backup.ts            what a backup file holds, and what came back from it
  network/checks.ts         the design checks: each one a record with its status, numbers and steps
  network/accepted.ts       findings an engineer accepted, and when they open again
  network/resultColours.ts  colours of spans and structures by check result, clearance to spare or section
  network/spotting.ts       moving, adding and repeating structures on the profile, with their live checks
  network/corridor.ts       corridor widths left and right of the line, by stretch
  network/areas.ts          restricted areas and what stands in or crosses them
  network/wireLengths.ts    wire length along the catenary, per span
  network/surveyed.ts       which stretches of the ground are surveyed
  network/zones.ts          land use along the lines and the clearance to keep there
  network/loadSpans.ts      wind and weight spans, checked against the tower types
  core/sagTension.ts        catenary constants from wire data and one known tension (network/sections.ts: per section)
  network/lineNotes.ts      trees, buildings, roads, rivers and underground parts along a line
  core/trace.ts             a logo as coloured shapes for the DWG
  core/svgToDwg.ts          the A3 sheets as a DWG, made from the same drawing that is printed
  core/surveyGround.ts      surveyed ground levels, used in place of the terrain model near a line
  core/surveyImport.ts      survey import from Excel / CSV (files read by core/tableRead.ts)
  core/structureList.ts     Structure List workbook, one sheet per line
  core/tabs.ts              lets only one browser tab at a time change a project
  core/drawings.ts          reads the drawings of a backup file, taking only valid values
  core/explorer.ts          what the Project Explorer saves: folders, line names, hidden objects
  core/explorerTree.ts      the Project Explorer's tree, worked out from the project
  map/MapView.tsx           map, terrain, sky/fog, weather styling, 2D overview layers
  map/navigation.ts         Google Earth–style camera: shift-drag orbit, fly-to, keyboard, eye altitude
  map/sceneLayer.ts         Three.js layer: meshes, LOD, shadows, clouds, picking
  map/selectionLayer.ts     glow around a line, drawing, land use or note picked in the Project Explorer
  map/controller.ts         tools: build / connect / auto-route / move / bulldoze, ghosts, validation
  core/terrain.ts           ground elevation read from the terrain tiles, whatever the camera shows
  core/elevations.ts        fills in structures whose elevation is missing (after undo, import)
  ui/Ribbon.tsx             the tool tabs (in the title bar) and the named tools under them
  ui/Tooltip.tsx            one tooltip for every title, with its shortcut key
  ui/Toast.tsx, busy.ts     "Deleted ... Undo" messages, and what a long task is doing
  ui/Shortcuts.tsx          the list of keys (press ?), also shown in Help
  ui/PropSection.tsx        the parts of the Properties panel that fold away
  ui/Shell.tsx              title bar and status bar
  ui/Search.tsx             the search box: tools (commands.ts, findCommands.ts), objects of the project, places
  ui/PlacingBar.tsx         the options over the map while a tool that places is on
  ui/explorer/              Project Explorer: tree, search, menu, folders, show / hide
  ui/Side.tsx               side panel frame: heading, hide button, draggable edge (width is remembered)
  ui/ViewTabs.tsx           view tabs: Plan view, 3D view, Plan and profile, Tower schedule, Checks
  map/views.ts              Plan and 3D cameras on the one map; keeps the tabs in step with the camera
  ui/ProjectDialogs.tsx     windows of the Project and Design tabs: criteria, information, wires, templates, backup
  ui/Checks.tsx             runs the checks and shows them; ui/mark.ts is the place one of them is about
  ui/Dock.tsx               Tower schedule, Plan and profile, Checks: below the map or as a full view
  ui/layout.ts              opening layout, light / dark theme and panel sizes (kept in this browser)
  ui/actions.ts             clear, backup / restore and exports
  ui/                       properties panel, dialogs, rain overlay
  workspace.css             colours for both themes and the workspace layout (styles.css: the parts inside it)
```

Structure elevations (`elev`) are **true metres**; `0` means not read yet. Terrain
exaggeration only changes how the map is drawn, never the profile, schedule or exports.

## What's in this prototype

**Phase 1 — environment:** 3D terrain over the whole country, camera locked
to the Philippines, top / isometric / ground-level views,
satellite/streets/topo basemaps, terrain exaggeration. The camera navigates like
the Laguna Floating TL Map (Cesium-style): right-drag zoom, middle/Ctrl/Shift-drag
tilt and rotate, double-click fly-in with a slow orbit, Esc to return, and R to reset
to north-up top-down. Google Earth extras: a draggable compass, a ground view,
search for tools, structures and places (OpenStreetMap Nominatim, Philippines only, or typed coordinates),
keyboard flight, and an eye-altitude status bar with a scale bar.

**Phase 2 — placement:** 12 structure types: DC/SC suspension, angle, DC/SC
dead-end, special crossing (aviation-banded), steel poles SC/DC, a 13.8 kV
distribution pole, a substation, a thermal plant and a solar farm. Each has a
ghost preview that turns green or red with a reason, T to rotate, and checks for
territory, water and spacing. You can move a structure (wires update live, and the
info panel shows its PRS92 coordinates changing) or type PRS92 coordinates to put it
at an exact spot, and delete it with a topple/collapse animation.
Each tower or pole's **insulator length** can be adjusted in its info panel
(− / +, or type a value; the crossarms stay fixed, so longer strings hang the
conductors lower and the sag/clearance update). **Straighten section** lines up the suspension towers between two angle/dead-end
towers on a straight, evenly spaced path (with Undo).

**Names & confirmed edits:** structures can be renamed (info panel ✎, or ✎ in the
schedule; names must be unique and show up in exports, pins and drawings; empty =
automatic number). Changes made from a structure's info panel (move, rotate,
insulator, coordinates, name, straighten) show live but stay unsaved until
**Save** (or Enter); **Cancel**, closing the panel or selecting something else
puts everything back, and unsaved changes are never autosaved.

**Ruler, drawing and unstring (on the map, and on the Build tab):** the **Ruler** (L) measures a path
click by click, with each segment's length and bearing and the total. Finished ruler
lines (double-click, Enter or Esc) stay on the map and are saved with the project;
click one to select it, Ctrl+click for several, and Delete or "Remove selected"
removes them. **Draw** (P)
adds lines, areas, rectangles and circles in a chosen colour and width, labelled with
their length / area and kept per project under Drawings in the
Project Explorer. **Unstring** (K) removes
the conductors of a clicked span and leaves both towers standing.

**Project Explorer (left panel):** a tree of everything in the project: transmission
lines (each with its structures and spans), substations and plants, structures not on a
line, access roads, line crossings, land use, trees, roads and notes, and drawings
(imported .kmz / .kml files with their own folders, and shapes drawn here). Empty groups
are not shown. Survey ground points and ruler lines are not in the tree.

- **Select:** click a row to select it on the map; the map moves only if the object is
  out of view. Double-click to zoom to it. Clicking an object on the map opens and
  selects its row.
- **Select several:** Ctrl+click adds or takes out one object of any kind, Shift+click (or
  Shift+arrows) selects a range, and Ctrl+A selects every open row, or every match of a
  search. The button at the top right of the list makes each click add or take out, for
  touch screens. The bar below the list hides, zooms to, moves or deletes all of them in
  one step; so do the menu and dragging. Ctrl+click on a tower on the map adds it too.
- **Folders:** add folders and subfolders, rename them (F2), and drag objects, lines or
  folders into them, or use "Move to folder". An object in no folder is in its usual
  group. One object is deleted at once, with Undo in the message; a line, a folder or several
  objects ask first. Removing only the folder keeps what is in it.
- **Show / hide:** the eye shows or hides one object, or everything under a folder, in
  Plan view and 3D view. A half eye means some are hidden; click it to show all. Hiding
  changes only the map, never the data, checks, schedule, profile or exports. Land use
  and notes are not drawn on the map, so they have no eye. A hidden object can still be
  selected in the tree, and stays hidden.
- **Search:** keeps the tree, opens the folders it needs, marks the matching letters and
  steps through the matches.
- **Menu:** right-click a row or use its dots button. Items of a drawing can be
  duplicated, and given another name, colour or width in Properties.

Folders, names and what is hidden are saved with the project and can be undone. Which
folders are open is saved too, but is not a step to undo. The backup file has all of this,
with the drawings and ruler lines. Backups made before 24 December 2026 have neither; restoring one
keeps the drawings and ruler lines already in the project.

**Properties (right panel):** with nothing selected it shows the circuit length by voltage, the
route length, the structures and the open findings. What can be done to the selected object is
right under its name.

**What the map shows:** the base map, place names, structure names, the ROW corridor and the
centreline are on the View tab, and the last four also in the right-click menu of the map.
Clouds, rain and the terrain height are in Settings.

**While placing:** a bar over the map has "Connect to the last tower" and "Turn crossarms to the
line". It shows only while a tool that uses them is on.

**Structure names & ROW overlaps:** each structure's name floats above it (toggle "Structure
names" on the View tab). A tower can't be placed, routed or moved so that its
centre stands inside another line's right-of-way (half the NGCP total width per voltage);
overlapping or crossing ROW corridors are allowed. Towers whose centre is inside
another line's ROW are listed in Checks.

**Clearance tables:** Design > Clearance tables shows the NGCP and PEC 2020 clearances and the
right-of-way widths, with the document and page each one comes from. The
checks use the clearance standard chosen in Design criteria: the NGCP standard, the PEC minimum or
the values typed for the project. With a standard, the gap to a crossing line comes from the voltages of both lines.

**Stringing (Build tab, C):** the stringing tools: String Conductors (C), Unstring (K) and Auto Route (DC / SC lattice, steel
poles, distribution), with the conductor spec of the current voltage.

**Access roads (Build tab, Roads, G):** a route access map with three classifications,
each with its own style: **existing access roads** (solid green), **proposed access
roads** (dashed orange) and **existing public roads** (barangay / municipal / national,
solid grey). Click points to draw a road; a click on a structure attaches that vertex
(it follows the structure), and vertices snap to other roads' vertices and centrelines
(Shift+click a road to branch off it). Double-click / Enter / Esc finishes. Select a
road to drag its vertices, drag a mid-point to add one, Alt+click a vertex to delete
it, or Delete the road. Each road has an ID (AR-01 …), name, classification, width,
start and end structure, remarks (kept with the road, not drawn) and a length measured
on the WGS 84 ellipsoid (Vincenty). The manager panel lists every road (ID, name,
class, length, width, connected structures) with zoom-to, edit, show / hide and
delete; a legend on the map toggles each classification. Roads are part of undo /
redo and the project save, appear in the Structure List ("Access roads" column), the
Excel export (Access Roads sheet), the DWG (a layer per classification) and Google
Earth (an Access Roads folder with a sub-folder per classification, in the same
colours). Google Earth .kmz / .kml lines can be imported as roads: folder names set the
classification and road ends near a structure are connected to it.

**Diving structure:** a low steel portal gantry used in pairs to take a line under
an existing transmission line: the conductors come down from the towers on strain
strings to a beam just above the ground-clearance target (jumpers under the beam, all
six phases side by side), cross under the other line, and go back up. Shield wires end
on short stubs at beam level, so nothing rises into the line above. Numbered DS-001 …,
it strings like any other line structure and has its own pin in Google Earth and a
diamond symbol in the DWG.

**Undo / redo:** Ctrl+Z and Ctrl+Y (or Ctrl+Shift+Z), plus ↶ ↷ buttons on the left
(greyed out when there is nothing to undo / redo). Structures, spans, access roads,
drawings / imported layers, the Project Explorer's folders and hidden objects, and the
coordinate system are all in the history. Each
action is one step (a whole move, a route, a straighten, a vertex drag); discarded
panel edits are not kept as steps.

**Spans at a structure:** the info panel lists the back and ahead spans (or every
connection at a station) with their lengths; while a structure is moved or edited
each shows the change from the saved length and turns red outside the span limits,
and the spans are labelled live on the map. **String to…** strings conductors from a
structure to any other; with several selected, **String in order** strings them by
number.

**Multi-select:** Ctrl+click structures (on the map or in the schedule) to select
several, then rotate, set insulator length, auto-orient or demolish them together.

**Plan & profile:** from any tower, pole or span, a drawing of the whole line:
ground profile, every structure, all the wires of each span and the clearance line
below the lowest conductor (spans too close to the ground in red). The grid is
20 m × 2 m, coarser when zoomed out; pick a horizontal scale or fit the whole line to
the width. A data block per structure gives its station, coordinates, height, elevation
and line angle. Under the profile runs a satellite map strip, or a straightened plan
with deflection angles and span lengths. Hover for elevations and clearance while a live
marker follows the same place on the map. The drawing can also be laid out on A3 sheets
with a title block, printed to PDF from the browser or downloaded as a DWG on PLS-CADD's
layer names (without the satellite picture). Click the logo space in the title block to add
the client's logo; the DWG holds both logos as filled shapes, so no picture file goes with it.

**Checks:** every check says Pass, Warning, Fail or Not evaluated, with the actual and allowed
values, the condition that governs, where the limit comes from and how it was worked out. "Go to"
marks the exact place in the plan, the 3D view and the profile. A check that misses something it
needs is Not evaluated and never passes: ground clearance needs a hot value, for example. A real
shortfall fails whatever else is missing. Ground that is not surveyed gives a Warning, and so does
a gap between two lines of the project that is too small only with one hot and the other cold.
The drawn structure, the typed code and the type of the quantity rules are compared; nothing is
changed. The checks are a design aid: an engineer has to review them.

**Accepted findings:** a failed check or a warning can be accepted with a name, a reason and a date.
It still shows its real result, is counted apart, and opens again when its numbers change.

**Reports:** design check, line crossings, and structure positions and heights, on screen, printed or
as Excel. The wire length of a span is worked out along its catenary, without splices or waste.

**Spot (profile):** drag a structure along the line, add one in a span, or repeat a distance, with
clearance, span and strength results while you move it. Line crossings are checked after the drop.
**View** can draw hot, everyday and cold together. A missing hot value is always said.

**Corridor and areas (Design tab):** your own widths left and right by stretch, and areas where no
structure may stand, one is required, or work costs more. The minimum right of way check keeps using
the widths of the standard. KMZ and DWG files do not have the areas.

**Revisions (Design tab):** named copies of the project with their check results and quantities, and
a comparison of any two. They are kept in this browser only; a backup can include them.

**Sheet sets:** a set keeps its stretch, scale, paper size and layout, and records what was issued.
A sheet that changed after its issue is marked. Later changes of the terrain model are not noticed.

**Design criteria (Design tab):** the clearance standard or your own clearances, the gaps to
crossing lines, trees and buildings, the distance to other lines, and the weather cases. Each group
has a source, edition and clause, and counts as confirmed only while its values stay the same.
Temperatures start empty, and ice is not included.

**Wire library (Design tab):** conductors and OPGW with their data sheet and who checked them. The
one chosen for a voltage is named in the schedule, labels, properties and sheets. It does not
change the sag.

**Project information (Design tab) and templates (Project tab):** one record of the project, which the title
block reads, and templates that start a new project with the same criteria, wires, quantity rules,
sheet details and columns. A template holds no structures, coordinates or confirmations, and is
kept in this browser; export it to a file to move it.

**Backup:** Save backup lists what the file holds and what it does not. After Restore, the totals
in the file are compared with what came back.

**Body and leg extensions:** a length typed for a lattice tower in the Tower schedule or Properties
(4.5, or BTB+4.5BE) raises the whole tower: the top and every wire go up by the body extension plus
the shortest leg, and the spacing between the wires stays the same. Typed heights are totals, so they
move by the difference. A text that is not a length is only a note. Projects saved before this keep
their heights: Properties offers to use the extensions written there. Poles are not extended.

**Tower types** can have a voltage, a project and a duty, so types with the same name keep their own
limits. When several fit a structure, choose one in Properties; until then its limits are Not evaluated.

**Line settings and Design criteria:** Line settings (Plan and profile) hold the names, heights and ground
levels of the structures of one line, and its sag worked out from a tension. What counts for every line is
typed in Design criteria, saved with the project:
catenary constants of the conductor and OPGW, clearances by land use and tower types. Without a hot
constant the wires are drawn at everyday sag, and the hot clearance is not evaluated. Structure heights and surveyed ground elevations can be entered too; the
ground between surveyed structures is adjusted to meet them.

**Sag from tension:** enter the wire data and one known tension in Line settings, and the
hot, everyday and cold constants are worked out for the line, or for each section between
strain structures at its own ruling span. It uses one modulus and one expansion for the
whole wire, level spans and no creep curves, so check it against your sag-tension program
before use in a final design.

**Notes along the line:** mark trees, buildings, roads, rivers and a part that goes on
underground. Things with a height show their gap to the lowest conductor, and Checks lists
those closer than the smallest gap set in Design criteria.

**Line crossings:** enter another line that yours passes under or over, by its voltage,
its place along the line and the height of its wire. The profile shows the gap to the
OPGW and the conductor, the map marks the place, and Checks lists every gap below the
minimum. Lines of the same project that cross each other are found automatically.

**Lengths and angles** are computed on the WGS 84 ellipsoid. Before, north-south
distances read up to 0.7% long, so lengths in older projects may change slightly.

**One tab at a time:** a project can be changed in one browser tab at a time, so two tabs do not
overwrite each other. Opening it in a second tab gives a choice: use it there (the first tab saves
its work and waits) or open another project. Different projects can be open side by side,
and each window opens its own again after a refresh. This works within one browser; projects are not shared between browsers or computers.

**Projects & tower schedule:** each project is its own network, saved in the
browser (new / open / rename / delete from the title bar). Every structure gets a
number in the order it is plotted (T-001, SS-002 …). The tower schedule lists them
live with zone, easting/northing, lat/lng, elevation, height, heading, line
angle and connections, and exports to Excel (.xlsx, with a Spans sheet; strings follow the
kind of tower, and the conductor length counts every wire of a bundle), DWG or
Google Earth (.kmz: a pin per structure showing only its name, plus the lines,
centerlines, ROW corridors and access roads).
**Coordinate system:** the schedule's "Coordinates" picker sets the project's CRS:
PRS92 / PTM (auto zone, or Zones I–V, EPSG:3121–3125), Luzon 1911 / PTM Zones I–V
(EPSG:25391–25395) or WGS 84 / UTM 50N–52N. Structures are stored in WGS 84, so a
change re-projects every Easting / Northing with proj4 (real datum shifts, nothing
moves); structures outside the chosen zone are flagged. With the auto zone, a connected
line keeps the one PTM zone most of its structures are in, so its coordinates do not jump
where it passes into the next zone, and a DWG is in one zone throughout. Typed coordinates, the info
panel and the Excel / DWG exports use the same system.
**Import** a .kmz/.kml (project menu, or the left panel) as a reference
drawing: its pins, lines and areas are shown exactly as in Google Earth, in their own
colours and widths, with pin names. Nothing is turned into structures or spans. Each
project keeps its imported drawings, listed with the file's own folders under Drawings in
the Project Explorer, where they can be hidden, zoomed to or removed; click a line or area
for its name.

**Phase 3 — conductors:** stringing between towers is automatic while you
place them, and you can also string between existing structures. Spans follow
a real catenary with an elevation difference. Phases are matched to keep circuits
from crossing. Lines can be 1 or 2 circuits, with 1, 2 or 4-conductor bundles per
phase and 1 or 2 OPGW/ground wires. Strain towers get jumper loops. Substation
bays are allocated to the nearest free bay. Span length is limited by voltage and
structure type. A ground-clearance check runs per span. Crossarms orient to the
line automatically (they bisect the angle at a turn). The **Auto Route** tool
places towers at the ruling span between two clicks.

**Phase 4 — animation:** construction rise and conductor-stringing
animations, wind sway with gusts, glow and moving power-flow pulses on
energised lines, a fixed late-morning sun with dynamic shadows on the
terrain, a drifting cloud deck, and rain with lightning flashes.

**Phase 5 — network:** generating sources and substation loads,
energised and de-energised states, circuit-km per voltage, and a
line-angle compliance warning.

**Phase 6 — performance:** shared cached geometry per (type, voltage), always
drawn at full detail. Shadows are re-rendered only when something changes, and the
terrain shadow catcher is rebuilt only once the camera settles. Below zoom 10.3 the
3D layer is replaced by a 2D overview. Conductor geometry is rebuilt only when an end
changes. Wind and flow animation run in the GPU shader.

## Next steps
- Glb import for custom tower models (the registry already takes any geometry builder)
- Load-flow lite (line ratings, overload colouring), N-1 outage toggling
- Real NGCP corridor/substation reference layer
- Instanced rendering for very large networks; code-splitting the bundle
