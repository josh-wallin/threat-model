# Strike Assessment Tool — User Guide

The Strike Assessment Tool adjudicates missile and drone attacks against
layered air defenses in the Middle East. You set the Blue defenses (the
**laydown**), you set the Red attacks, and the tool calculates which
threats each defensive system destroys and which threats get through.

The tool runs in a web browser. It has no server and no account.

- Live site: <https://josh-wallin.github.io/threat-model/>
- Repository: <https://github.com/josh-wallin/threat-model>

This guide has two parts:

- [Part 1](#part-1--work-in-the-tool) tells you how to enter laydowns,
  attacks and settings by hand, run simulations, read the results, and
  change and re-simulate results.
- [Part 2](#part-2--work-with-files) tells you how to make, export, load
  and simulate laydowns and attacks from files.

[Terms](#terms) at the end of this guide defines the words that the tool uses.

---

## Before you start

**Where your work is kept.** The tool keeps all your work in the
browser's local storage, on your computer only. Other people do not see
it. A different browser or computer starts from the default data. To
share or keep work, export it to a file (see [Part 2](#part-2--work-with-files)).

**Reset.** **Reset to Default** (top right) deletes all your local work:
laydown changes, magazines, history, queue, and imported Pk table and
doctrine. The builder drafts stay. Export your work first if you need it.

**The four builder pages.** **Blue Builder**, **Red Builder**,
**Pk Builder** and **Doctrine Builder** open in new browser tabs. Each
builder keeps its own draft. A draft does not change the tool. To use a
draft in the tool, export it from the builder and import the file into
the tool.

![The main tool page](images/tool-overview.png)

The main page has three areas:

| Area | What it contains |
|---|---|
| Header | Badges that show the active **Laydown**, **Attack**, **Pk table** and **Doctrine**; the builder links; the import, export, **History** and **Reset to Default** buttons |
| Left panel: **Target & Defenses** | The target menu, a map, and the defensive systems that protect the selected target |
| Right panel: **Attack Configuration & Simulation** | The attack builder, the attack manifest, the queue, and the simulation results |

---

## Part 1 — Work in the tool

### 1.1 Select a target

1. In **Target**, select a location. Locations are grouped by country.
   Sea locations (for example "Strait of Hormuz") are under
   "United States".
2. The map shows the target (red dot). Dashed circles show the range of
   systems at other locations that can reach this target.
3. **Defensive Layers** lists every system that can defend the target.

![The defenses of Dubai](images/defense-panel.png)

The defense list has these cards, in this order:

| Card | Meaning |
|---|---|
| ✈ **Patrol** card | A combat air patrol (CAP) based at this target. |
| Own system | A system placed at this target. Outer layers come first. |
| Card with a blue 📍 location badge | A system at another location that is in range of this target. The badge shows where it is and the distance. |
| **CAPs elsewhere** | CAPs that cannot reach this target. You can move one here (see [1.8](#18-move-a-combat-air-patrol-cap)). |

On each card:

- The **threat chips** show the threat types that the system engages. A
  **dimmed, dashed chip** is a threat type that the system *can* engage
  (its Pk is more than 0) but that the doctrine does not use it against.
  You can still use it on one attack (see [1.10](#110-engage-a-system-outside-the-doctrine)).
- **N / M interceptors** shows the interceptors loaded now and the full
  load. Click the first number to type a new value. Click **↺** to
  refill that system.
- **↻ N reserve chips** shows the reloads that are not loaded yet. One
  chip is one full load of one system.
- Click the battery count to change the number of batteries.
- **⊘** excludes the system from simulations (the card shows
  **EXCLUDED**). Click **⊘** again to include it.
- **✕** removes the system from this target (own systems and patrols only).

A system at another location is included by default if its operator is
the United States or the target's own country. A sea location also
includes its nearby partner countries (for example Oman and the UAE at
the Strait of Hormuz). Other systems are **EXCLUDED** by default. Click
**⊘** on the card to include or exclude a system.

![Dimmed chip: SM-6 can engage drones, but the doctrine does not use it](images/capability-chips.png)

### 1.2 Change the defenses at a target

To add a system:

1. Click **+ Add Defense System** (below the cards).
2. In **System**, select a system, or a preset group (for example
   "Carrier Strike Group (CSG)"). A preset adds all its systems.
3. In **Quantity (batteries / systems)**, type the number.
   The form shows the total interceptors.
4. Optionally, type a note in **Notes**.
5. Click **Add System**. Click **Cancel** to close the form without a change.

![The Add Defense System form](images/add-defense-form.png)

Other controls in the **Defensive Layers** header:

- **Reset All Loadouts** refills every magazine at this target.
- **Reset to Default** sets this target back to the default laydown.

To change many targets at once, use the Blue Builder and a laydown file
(see [2.1](#21-make-a-laydown-file-blue-builder)).

### 1.3 Build an attack

1. In **Platform**, select a missile or drone type.
2. In **Salvo**, type how many are launched.
3. Click **Add**. The platform goes into the **Attack Manifest**.
4. Repeat for each platform type in the attack.

In the manifest, **✕** removes a row and **Clear All** removes all rows.
**Total** shows the number of platforms.

**Layers** (on a manifest row) lets you set, before the attack runs, how
many threats of that platform reach a given defensive system. Leave a
box blank to let the tool calculate it. The layers before that system
keep their results. Use it when the players agree that a different
number reached a layer.

![The attack builder, with the Layers editor open](images/attack-builder.png)

### 1.4 Run one attack

1. Select the target, and build the manifest.
2. Click **▶ Simulate Attack**.

The tool runs the attack against the defenses of the target. It uses the
interceptors that are loaded now. The results appear below. The
interceptors used are taken from the magazines, so the next attack has
fewer.

If you click **▶ Simulate Attack** again with the same manifest, the tool
asks first. A second simulation is a **second attack**: it uses the
interceptors that are left. To change the result of the attack that you
already ran, use the results controls (see [1.7](#17-change-a-result-and-re-simulate)).
You do not need to simulate again.

### 1.5 Run a sequence of attacks (the queue)

1. Build the first attack (target and manifest).
2. Click **+ Add to Queue**.
3. Select the next target, build its manifest, and click **+ Add to Queue**.
4. Repeat for each attack. The **Attack Queue** shows the attacks in order.
   **↑** and **↓** change the order. **✕** removes an attack.
   **Clear Queue** removes all attacks.
5. Click **▶ Simulate Queue**. The tool shows the list. Click **Simulate All**.

![The attack queue](images/attack-queue.png)
![The queue confirmation](images/queue-confirm.png)

The tool runs the attacks in order. Each attack starts with the
interceptors that the attack before it left. After the queue runs, the
tool shows the results of the last attack. Select another target to see
the result of the attack on that target.

> **Known issue.** If the selected target is in the queue when you
> click **▶ Simulate Queue**, its result may not show afterwards. Before
> you run the queue, select a target that is not in the queue. The
> attack is in the history in all cases. See the developer guide,
> [Known issues](DEVELOPER_GUIDE.md#9-known-issues).

### 1.6 Read the results

**Summary.** The summary shows the target, the threats launched, and the
**organic attrition** table: platforms lost before the first defenses
(launch failures, duds, range). Ballistic missiles lose 5%. Drones and
cruise missiles lose 5%, 10% or 15%, by distance from Iran. The rest
**arrive** at the first defensive layer.

![The results summary](images/results-summary.png)

**CAP positions.** This strip shows where each CAP is for this attack,
and whether it engages. See [1.8](#18-move-a-combat-air-patrol-cap).

**Threat sections.** There is one section for each threat type, with one
block for each platform. Each row is one **engagement**: one system
firing at one platform. A row shows:

- the system, its batteries and its location;
- **N killed / M in**: threats destroyed, and threats that reached this layer;
- **Pk**: the chance that one engagement destroys one threat;
- **N int.**: interceptors used (rounds for a gun).

Click **Details** for a full description of the engagement. Rows that say
"Cannot engage" or "Magazine exhausted" show systems that did not fire.

![A threat section](images/results-section.png)

**Final result.** The last box shows how many platforms get through
(penetrate) the defenses.

![The final result](images/results-final.png)

**History.** Each attack and each reload is an entry in the history. Click
**History** to see the list. Click an entry to go back to that point:
the tool shows the magazines and the results as they were. **VIEWING**
marks the current entry. If you then run a new attack or a reload, the
tool asks before it deletes the later entries.

![The history](images/history-dialog.png)

### 1.7 Change a result and re-simulate

The players can disagree with a result. You can change the result of any
row. The tool then re-simulates the rest of that attack, and every later
attack, automatically. It uses the same random numbers, so only the
effects of your change are different. You do **not** need to click
**▶ Simulate Attack** again.

1. Click **⚙** on the row. The override form opens below the row.

   ![The override form](images/override-form.png)

2. Change one or more boxes:

   | Box | Meaning |
   |---|---|
   | **Incoming** | Threats that reach this layer. The difference is added (or removed) at this layer. Earlier layers keep their results. |
   | **Killed** | Threats this system destroys. |
   | **Interceptors used** | Interceptors this system fires (**Rounds used** for a gun). Lasers, microwave and jammers have no box: they use no interceptors. |

   - **An empty box is automatic.** The grey number in an empty box is
     the current value.
   - **Kills only:** the system uses kills × interceptors per threat,
     but not more than are loaded.
   - **Interceptors only:** the kills stay as shown. To let the kills
     follow from the Pk with that number of interceptors, empty
     **Killed**.
   - **Both:** the tool uses both values as you typed them. A system can
     have more kills than interceptors.
   - **More interceptors than are loaded:** the rest comes from the
     system's reserve chips. If the magazine and the reserve do not hold
     that many, the tool tells you how many are available.

3. Click **Apply**. Or click **Disengage** if the system does not fire at
   all. Its threats then go to the next layer.

The row then shows a **⚡ Override** badge. Click **✕** on the badge to
remove the change. **Clear all overrides** (in the notice above the
results) removes all changes on this attack.

You can change the result of an earlier attack too. Open **History**,
click the attack, and change its rows. The tool re-simulates the later
attacks.

### 1.8 Move a combat air patrol (CAP)

A CAP can fly to another location. The players can decide that a CAP
engages threats that are not in its normal range. A CAP that moves stays
at the new location until you move it again or return it home.

**On an attack that you already ran:**

1. Open the result of the attack (select its target, or use **History**).
2. In the **CAP positions** strip, select the new location. The menu
   starts on the target of the attack.
3. Click **Move from this attack on**.

![The CAP positions strip](images/cap-strip.png)

The tool re-simulates this attack and every later attack with the CAP at
the new location. The CAP engages at the new location, and at every
location in its range from there. If its home is still in range, it
still defends its home.

- **Return home from this attack** puts the CAP back at its home from
  this attack on.
- **Undo this move** removes a move that you made on this attack.

**Before the next attack:**

- On the CAP's card, select a location and click **Move**. Or, at the
  location where you want it, click **Move here** under **CAPs elsewhere**.
- The move applies to the next attack that you simulate. **Return home**
  and **Cancel** are on the same card.

![A moved CAP's card](images/cap-card.png)
![CAPs elsewhere](images/caps-elsewhere.png)

### 1.9 Reload

Click **↻ Reload** (top of the left panel). The tool fills each magazine
from that system's reserve chips, at every location. One chip refills
one system; part of a chip gives part of a load. The reload is an entry
in the history.

### 1.10 Engage a system outside the doctrine

The doctrine sets which systems engage each threat type. On one attack,
the players can decide to use a system that the doctrine does not use.
For example, they can fire SM-6 at drones to defend a ship.

1. Open the result of the attack.
2. In the threat section (for example **Drone / Loitering Munition**),
   select the system in the menu. The menu shows only systems that are
   in this attack, in range, and able to engage that threat type
   (Pk more than 0).
3. Click **Engage outside doctrine**.

![Before: SM-6 is offered for drones](images/off-doctrine-before.png)
![After: SM-6 engages after SM-2](images/off-doctrine-after.png)

The tool re-simulates this attack and the later attacks. The system
engages in the position that the default doctrine gives it. The section
and the rows show **⚑ outside doctrine**. Click **✕** on the tag to stop.
This change applies to this attack only.

### 1.11 Change the Pk table and the doctrine

- The **Pk table** gives, for each system and platform, the chance that
  one shot destroys one threat, and the shots fired at each threat.
- The **doctrine** gives, for each threat type, the systems that engage
  it and their order. It also gives the order in which threat types are
  processed.

To change them, use the Pk Builder and the Doctrine Builder, then import
the file (see [2.4](#24-make-and-load-a-pk-table-pk-builder) and
[2.5](#25-make-and-load-a-doctrine-doctrine-builder)). The header badges
show the active Pk table and doctrine.

### 1.12 Export the report (PDF)

1. Click **Export PDF**. The browser print dialog opens.
2. Select **Save as PDF** as the printer, and save the file.

The report has one section for each attack: the platforms, every
engagement, the interceptors used, the moves of CAPs and the systems used
outside the doctrine. At the end, it has the final magazines, the Blue
chips to remove from the board, and the Red losses.

![The first page of the report](images/pdf-report.png)

---

## Part 2 — Work with files

The tool and the builders use four JSON file types. All four are plain
text files.

| File | Made by | Loaded in the tool with |
|---|---|---|
| Laydown file | Blue Builder, or **Export Laydown** in the tool | **Import Laydown** |
| Attacks file | Red Builder | **Import Attacks** |
| Pk table file | Pk Builder | **Import Pk Table** |
| Doctrine file | Doctrine Builder | **Import Doctrine** |

The formats are in [2.7](#27-file-formats).

### 2.1 Make a laydown file (Blue Builder)

1. In the tool, click **Blue Builder**. The page opens in a new tab.
   The first time, it starts from the default laydown. After that, it
   opens your last draft.
2. The page shows every target as a card, grouped by country. Click a
   country name at the top to go to that country.
3. On a target card, click **+ Add Defense System**. Fill the form. You
   can use the keyboard only: type, then press Enter to go to the next box.
   - **System**: type part of a name (for example "pat" or "thaad"),
     then press Enter. A preset adds all its systems.
   - **Quantity (systems)**: the number of systems.
   - **Operator**: the country that operates the system (for example
     "uae", "us"). The default is United States.
   - **Chips**: the total number of loads, **including** the load in the
     system at the start. For example, 3 chips for 1 system means 1 load
     plus 2 reloads. 0 starts empty. 0.5 is a half load.
   - **Notes** (optional). Press Enter or click **Add System** to add the
     system.
4. To change the chips of a system, click its chip count. To remove a
   system, click **✕**.
5. Type a name in **Laydown name** (optional).
6. Click **⬇ Export Laydown**. The browser saves the file
   (`<name>_laydown.json`).

![The Blue Builder](images/blue-builder.png)
![Adding a system in the Blue Builder](images/blue-add-form.png)

Other buttons: **Load Default Laydown** starts again from the default
laydown. **Import Laydown…** opens a laydown file to edit it.
**Clear All** removes all systems. **← Tool** goes back to the tool.

### 2.2 Make an attacks file (Red Builder)

1. In the tool, click **Red Builder**. The page has five columns,
   **Attack 1** to **Attack 5**.
2. In a column, select the **Target**.
3. In **Platform**, type part of a name or a threat type (for example
   "fat" or "mrbm"), then press Enter.
4. In **Salvo**, type the number, then press Enter (or click **Add**).
5. Repeat for each platform. **✕** removes a platform. **Clear** empties
   the column.
6. Type a name in **Attack set name** (optional).
7. Click **⬇ Export Attacks**. The browser saves the file
   (`<name>_attacks.json`). Only columns with a target and at least one
   platform go into the file.

![The Red Builder](images/red-builder.png)

**Import Attacks…** opens an attacks file to edit it (the first five
attacks). **Clear All** empties all columns.

An attacks file can hold more than five attacks if you edit it in a text
editor. The tool accepts any number.

### 2.3 Load and simulate files in the tool

**Load a laydown:**

1. Click **Import Laydown**, and confirm.
2. Select the laydown file.

The laydown replaces the defenses at **all** targets. A target that is
not in the file has no defenses. Each system starts loaded, which uses
one chip per system. The other chips are reserve. An entry with fewer
chips than systems starts partly loaded. The **Laydown** badge shows the
name.

**Load attacks and run them:**

1. Click **Import Attacks**, and confirm.
2. Select the attacks file. The attacks go into the **Attack Queue**. The
   **Attack** badge shows the name.
3. Optionally, change the order or remove attacks in the queue.
4. Click **▶ Simulate Queue**, then **Simulate All**.

Importing a laydown or attacks sets all magazines back to their start.

**Recommended order for a game turn:**

1. **Import Pk Table** and **Import Doctrine** (only if you do not use the defaults).
2. **Import Laydown**.
3. **Import Attacks**, then **▶ Simulate Queue**.
4. Discuss the results. Change rows, move CAPs, or engage systems outside
   the doctrine as needed.
5. **Export PDF** for the record. **Export Laydown** to save the state
   (see 2.6).

### 2.4 Make and load a Pk table (Pk Builder)

1. In the tool, click **Pk Builder**. The page shows a table: platforms
   are rows, defensive systems are columns.
2. Each cell has two numbers. The top number is the **Pk per shot**
   (0 to 1). The bottom number is the **shots** per threat (rounds per
   burst for a gun; directed-energy systems have none). Pk 0 means
   "cannot engage".
3. Click a number to change it. Enter saves and goes down one row.
   Escape cancels.
4. Dimmed cells have Pk 0. Hatched cells are pairs that the default
   doctrine does not use.
5. **Tier multipliers** (low / medium / high) change the Pk at random,
   once per engagement. If all three are 1, there is no random change.
6. Type a name in **Table name**, and click **⬇ Export Pk Table**.
7. In the tool, click **Import Pk Table**, and select the file.

![The Pk Builder](images/pk-builder.png)

The new table applies to the attacks that you run after you import it.
Attacks that you ran before keep their results. A changed result on such
an attack is re-simulated with the new table. The tool shows a notice on
results that were made with a different table.

### 2.5 Make and load a doctrine (Doctrine Builder)

1. In the tool, click **Doctrine Builder**. Each column is one threat
   type. The number on a column is the order in which the tool processes
   that threat type. Drag a column header, or use **◀ / ▶**, to change
   the order.
2. In a column, the cards are the systems that engage that threat type,
   outer layer first. Drag a card, or use **▲ / ▼**, to change the order.
   **✕** removes a system. **+ Add system** adds one. A card with 🔒 is
   locked: you cannot move or remove it.
3. Type a name in **Doctrine name**, and click **⬇ Export Doctrine**.
4. In the tool, click **Import Doctrine**, and select the file.

![The Doctrine Builder](images/doctrine-builder.png)

**Load Default Doctrine**, **Import Doctrine…** and **Clear All** are on
the same page.

### 2.6 Save the state of a game (Export Laydown)

**Export Laydown** in the tool saves the current laydown as a laydown
file. The file keeps the ammunition that is left: each system's loaded
interceptors and reserve chips become its chip count. To continue the
game later, import this file with **Import Laydown**.

The file keeps the laydown and the ammunition only. It does not keep the
history or the results. Use **Export PDF** to keep the results.

### 2.7 File formats

You can make and change these files in a text editor. Ids must match the
ids in the `data/` folder of the repository: targets in `targets.json`,
systems in `defenses.json`, platforms in `attacks.json`. The tool skips
unknown ids and tells you how many it skipped.

**Laydown file**

```json
{
  "version": "1.0",
  "name": "Gulf coast",
  "defaults": {
    "dubai": [
      { "id": "dubai_d1", "system": "patriot", "quantity": 2,
        "operator": "United Arab Emirates", "chips": 3, "notes": "" }
    ]
  }
}
```

| Field | Meaning |
|---|---|
| `defaults` | One list for each target id |
| `id` | A unique id for this entry. A shared patrol uses `shared_<system>` and can be listed at more than one target. |
| `system` | A system id from `defenses.json` |
| `quantity` | Number of systems |
| `operator` | The country that operates it |
| `chips` | Total loads, including the first load (optional; default 1) |
| `notes`, `disabled` | Optional. `"disabled": true` excludes the entry. |

**Attacks file**

```json
{
  "version": "1.0",
  "name": "Opening salvo",
  "attacks": [
    { "targetId": "tel_aviv",
      "platforms": [ { "platformId": "shahed_136", "quantity": 50 },
                     { "platformId": "khorramshahr", "quantity": 6 } ] }
  ]
}
```

The attacks run in the order of the list. A `type` field on a platform
is allowed and is not needed.

**Pk table file:** `{ version, name, tiers: { low, medium, high },
cells: { systemId: { platformId: { pk, shots } } } }`.

**Doctrine file:** `{ version, name, typeOrder: [threat types],
engage: { threatType: [systemIds in order] }, locked: [systemIds] }`.

---

## Terms

| Term | Meaning |
|---|---|
| Attack manifest | The platforms and counts of one attack |
| Attrition (organic) | Platforms lost before the first defenses |
| CAP | Combat air patrol: fighter aircraft that engage cruise missiles and drones |
| Chip | One full load of one system (a game-board token) |
| Doctrine | The systems that engage each threat type, and their order |
| Engagement | One system firing at one platform in one attack (one row of the results) |
| Laydown | The defensive systems at each location |
| Magazine | The interceptors loaded in a system now |
| Override | A change that you make to a result row |
| Pk | Probability of kill |
| Platform | A type of missile or drone |
| Queue | Attacks that run in order |
| Reserve chips | Loads that are not in the system yet |
| Threat type | MRBM, SRBM, cruise missile, jet-powered drone, drone, FPV drone |
