# How to Run Transmission Line Builder

A step-by-step guide to starting Transmission Line Builder on your Windows PC.

---

## Before you start

You need:

| Requirement | Notes |
|---|---|
| **Windows 10 or 11** | |
| **Internet connection** | The map imagery and 3D terrain stream online while you play. |
| **Node.js** | Already on this PC as a portable copy. The launcher finds it automatically. |
| **A modern browser** | Chrome or Edge recommended. |

The project lives in this folder:

```
Desktop\Transmission Line Builder
```

If your folder has a different name, use that name in the steps below.

---

## Method 1 — Double-click launcher (recommended)

### Step 1. Open the project folder
Open **File Explorer** → **Desktop** → **Transmission Line Builder**.

### Step 2. Start the launcher
Double-click **`Start Transmission Line Builder.bat`**.

A black Command Prompt window opens.

- **First time only:** it says `Installing dependencies - first run only...` and downloads the libraries the app needs. This takes about 30 seconds.
- After that it prints `Starting Transmission Line Builder at http://localhost:5173`.

### Step 3. Wait for the browser
Your browser opens to **http://localhost:5173** automatically.

> If the page shows "This site can't be reached", wait 2–3 seconds and press **F5**. The server can take a moment longer than the browser to start.

### Step 4. Choose how to begin
The welcome screen offers one button:

- **Continue my network / Start with an empty map**: goes straight to the map.

### Step 5. Stop the simulator when you're done
Close the black Command Prompt window, or click into it, press **Ctrl + C**, then type **Y** and press **Enter**.

Your network is saved automatically in the browser, so it'll be there next time.

---

## Method 2 — Run it from PowerShell

Use this if you prefer typing commands. Run each line in order.

### Step 1. Open PowerShell in the project folder
In File Explorer, open **Transmission Line Builder**, click the address bar, type `powershell` and press **Enter**.

Or open PowerShell anywhere and run:

```powershell
cd "$env:USERPROFILE\Desktop\Transmission Line Builder"
```

### Step 2. Make Node.js available in this window

```powershell
$env:PATH = "$env:LOCALAPPDATA\Programs\node-v24.21.0-win-x64;$env:PATH"
```

> You need this line every time you open a **new** PowerShell window, unless you install Node.js from nodejs.org (see Troubleshooting).

### Step 3. Install dependencies (first time only)

```powershell
npm.cmd install
```

### Step 4. Start the server

```powershell
npm.cmd run dev
```

When you see `Local: http://localhost:5173/`, the app is running.

### Step 5. Open the app
Go to **http://localhost:5173** in your browser.

### Step 6. Stop the server
Press **Ctrl + C** in the PowerShell window.

> **Important:** in PowerShell, always type **`npm.cmd`**, not `npm`. Plain `npm` triggers the error *"running scripts is disabled on this system"*.

---

## Your first transmission line (2-minute tutorial)

1. **Fly somewhere.** Click the **search box** at the top (or press **/**). Pick a region such as *Laguna de Bay*, or type a town name and press **Enter**.
2. **Place a power source.** On the **Build** tab open **Plant**, choose a power plant and click on land.
3. **Pick a voltage.** Click **230 kV** on the **Build** tab.
4. **Build towers.** Choose **DC susp.** on the **Build** tab. Click the power plant to start from it, then click across the land. Each click places a tower and strings conductors from the previous one. Keep towers within about 500 m of each other; the preview turns red and tells you if a span is too long.
5. **Finish at a substation.** Right-click to end the line. Open **Substation** and place one it within about 500 m of your last tower. Then choose **String** and click your last tower and the substation; conductors are strung between them.
6. **Watch it energise.** Lines connected to the power plant glow with moving power-flow pulses. Double-click a tower to fly in for a closer look.

**Faster option:** **Build** tab → **Auto route** → **DC Lattice**, then click a start point and an end point. Towers are placed along the terrain automatically.

---

## Controls

The camera works like the **Laguna Floating TL Map**, plus a few Google Earth extras.

**Views**

The tabs under the toolbar switch the workspace between **Plan view**, **3D view**, **Plan and profile**, **Tower schedule**, **Quantities** and **Checks**. Plan and 3D each remember their own camera. If you pan or zoom, the other one follows you to the same place. Picking a building tool brings the map back. **Split view**, at the end of the tabs, puts a panel below the map, and takes it away again. From a full-size view it puts that one below the map. You can also right-click a tab and choose **Open below the map**.

The tools are on four tabs: **Project** (files in and out), **Build** (structures, conductors, access roads), **Design** (criteria, wires, land, reports, revisions) and **View** (what the map shows, workspaces). The **ruler** and **draw** tools are buttons on the map. Not sure where a tool is? Type its name in the search box.

**Camera**

| Action | Control |
|---|---|
| Pan the map | **Left-drag**, **W A S D** or **arrow keys** |
| Zoom | **Mouse wheel** (toward the cursor), or **right-drag** up/down (down = closer) |
| Rotate and tilt | **Middle-drag**, **Ctrl + drag** or **Shift + drag** |
| Rotate and tilt with keys | **Shift + arrow keys**, or **Q / E** to orbit |
| Zoom with keys | **+ / −** or **Page Up / Page Down** (hold) |
| Fly in to a tower or span | **Double-click** it (Select tool). The camera then slowly orbits it until you click, drag or scroll. Turn the orbit off in **⚙ Settings** |
| Leave the fly-in view | **Esc**: flies back to where you were and clears the selection |
| Zoom in on a point | **Double-click** empty ground (Select tool) |
| **Reset view** (face north, look straight down at the spot you're exploring) | **R**, or right-click the map → **Reset the view** |
| Face north | **N**, or click the **compass** |
| Look straight down | **U**, or the **Plan view** tab |
| Rotate freely | **Drag the compass ring** |
| Search for a tool, a structure, a place or coordinates | **/** or **Ctrl + F** |
| Fit your whole network in view | The **fit** button on the map, below the zoom buttons; the whole country if you haven't built anything yet |
| Top / isometric / ground view | **1 / 2 / 3** |

**Building**

| Action | Control |
|---|---|
| Place / select | **Left-click** |
| Cancel / end the current line | **Right-click** or **Esc** |
| Rotate the structure being placed | **T** (clockwise) / **Shift + T** |
| Select, move, delete tools | **V / M / X** |
| String conductors between existing structures | **C** |
| Construction menus | **F1 – F5** |
| Change voltage | **[ / ]** |
| Delete the selected item | **Delete**. One object goes at once, and the message has **Undo**. Several objects: it asks first |

The status bar at the bottom shows the cursor position, ground elevation, **eye altitude**, heading and tilt. A scale bar sits beside it.

**Search tips:** type the name of a tool to use it, such as *ruler* or *clearance*; the list says where its button is. Type *T-012* to go to a structure. For a place, type a city, town, barangay or landmark and choose **Search the map**; results come from OpenStreetMap and are limited to the Philippines. You can also type coordinates such as `14.58, 121.03`.

> 3D towers appear once you zoom in past roughly city level. When zoomed out, the network shows as coloured lines on the map.

---

## Plan and profile

Select a tower, pole or span and open the **Plan and profile** tab to see the whole line from the side.

- **Sag constants:** **Design** tab → **Design criteria** → **Sag constants** takes the catenary constants from your sag-tension design, so the wires hang as designed. A clearance line is drawn below the lowest conductor. Without a hot constant, the hot clearance is **Not evaluated**.
- **Design criteria:** **Design** tab → **Design criteria** holds the clearance standard, clearances, gaps and weather cases, with their source and whether they are confirmed.
- **Ground line:** solid where the ground is surveyed, dashed where it comes from the satellite terrain model.
- **Heights and elevations:** enter structure heights and surveyed ground elevations where you have them.
- **The drawing:** shows all wires, a 20 m × 2 m grid (coarser when zoomed out), a data block for each structure and a satellite map strip. Pick a scale, or fit the whole line to the width.
- **Line crossings:** add another line that yours passes under or over. The profile shows the gap, and **Checks** lists the gaps below the minimum. In **Checks**, **Go to** marks the exact place on the map and the profile.
- **Hot, everyday, cold:** enter the constants for each in **Design criteria** and switch the drawing between them. Ground clearance is always judged hot; line crossings are checked hot and cold.
- **Land use:** mark a road, railway, farm or other stretch under the line with **Add** → **Add land use**. It keeps its own clearance.
- **Trees, roads and notes:** **Add** → **Add note** marks a tree, building, road, river or underground part. Give a tree or building its height to see the gap to the conductor. Set the smallest gap allowed in **Design criteria**.
- **Sag from tension:** **Line settings** → **Work out from tension**. Enter the wire data and one known tension, then use the constants for the whole line or by section. Check them against PLS-CADD before a final design.
- **Tower types:** list each type's angle, wind, weight and uplift limits in **Design criteria**. Structures past a limit appear in **Checks**.
- **Survey:** **Project** tab → **Survey (Excel/CSV)** reads structures or ground points. Import the structures first. Ground points within 10 m of the line replace the satellite terrain.
- **Structure list:** **Project** tab → **Structure list**. Add soil class, extensions, hardware and remarks in the **Tower schedule**: **Columns** → **Structure list**.
- **Spot:** press **Spot** to drag a structure along the line, add one in a span, or place them at a repeated distance. The results change while you move it. Line crossings are checked after you drop it.
- **Several conditions:** **View** → **Show conditions** draws hot, everyday and cold together.
- **Corridor widths:** **Design** tab → **Corridor** sets your own widths left and right of the line. The right of way check still uses the widths of the standard.
- **Restricted areas:** **Design** tab → **Areas** marks where no structure may stand, one is required, or work costs more.
- **Accept a finding:** in **Checks**, open a warning or a fail and accept it with your name and reason. It opens again if its numbers change.
- **Printing:** lay the drawing out on A3 sheets, print, and choose **Save as PDF** in the print window.
- **Set up sheets:** in **Sheets**, this menu holds the sheet details, the sheet set of the line, all sheet sets and saved layouts. The project title, client and numbers are typed once, in **Design** → **Project info**.
- **Sheet sets:** a set remembers its stretch, scale, paper and layout. Record an issue, and sheets that change later are marked.
- **CAD sheets:** in **Sheets**, **Download DWG** gives the same sheets for AutoCAD, side by side, 1 unit = 1 mm on paper. The satellite picture is not included. Use **Zoom Extents** after opening.

> Lengths and angles are now computed on the WGS 84 ellipsoid. Before, north-south distances read up to 0.7% long, so lengths in older projects may change slightly.

---

## Quantities

Open the **Quantities** tab to see what a line needs: tower types, hardware, insulators, conductor and OPGW.

- **Start:** choose the 230 kV double circuit rules the first time, then open **Rules** and change what is different in your project.
- **Grey values** are worked out. Type over one to replace it, and clear it to go back.
- **Fill in from tower type** fills the empty counts. Undo takes them out again.
- **Length for wires:** type the length to order, or use **Round up**.
- **Insulators:** each line can have its own pieces in a set, and pieces to add to the total.
- **Red towers** have a line angle above the limit of their type.
- **Tower schedule (Excel)** exports the tower schedule with the same numbers.

> Quantities are for planning. Check them before ordering.

---

## Saving and sharing your network

- **Autosave:** your network saves in the browser every time you change it.
- **Save to a file:** **Project** tab → **Save backup** → **Download**.
- **Load a file:** **Project** tab → **Restore**.
- **Revisions:** **Design** tab → **Revisions** saves a named copy and compares it with now or with another one. Revisions stay in this browser, so include them when you save a backup.
- **Start over:** click the project name at the top left → **Clear map…**.

> Autosave belongs to one browser. If you switch from Chrome to Edge, save a backup in one and restore it in the other.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| **`npm : The term 'npm' is not recognized`** | Node.js isn't on the PATH in that window. Run the PATH line from Method 2, Step 2, or use the launcher. |
| **`npm.ps1 cannot be loaded because running scripts is disabled`** | Type **`npm.cmd`** instead of `npm`. You don't need to change any Windows security setting. |
| **`npm error ... Could not read package.json`** | You're in the wrong folder. `cd` into `Desktop\Transmission Line Builder` first. |
| **`Port 5173 is already in use`** | The simulator is already running in another window. Use that one, or close it and start again. |
| **"This site can't be reached"** | The server isn't running, or it's still starting. Check the black window is open, wait a few seconds, then press F5. |
| **The map is dark blue with no imagery** | Check your internet connection, then refresh the page. |
| **I can't see any towers** | Zoom in further. Below about zoom 10 the network is drawn as flat lines. |
| **"Node.js was not found"** (launcher) | Install the **LTS** version from **https://nodejs.org**, then run the launcher again. |
| **The app feels slow** | **⚙ Settings** → turn off *Dynamic shadows* and *Clouds*. |

### Optional: install Node.js permanently
Installing Node.js LTS from **https://nodejs.org** means you won't need the PATH line in Command Prompt.

In PowerShell you'll still need to type `npm.cmd` rather than `npm`.

---

## Quick reference

**Every time, easiest:** double-click `Start Transmission Line Builder.bat`.

**Every time, PowerShell:**

```powershell
cd "$env:USERPROFILE\Desktop\Transmission Line Builder"
$env:PATH = "$env:LOCALAPPDATA\Programs\node-v24.21.0-win-x64;$env:PATH"
npm.cmd run dev
```

Then open **http://localhost:5173**.
