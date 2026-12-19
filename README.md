# AB LIVE AutoLink

> 🌐 **ablive.tech/software/autolink** · [Product page](https://ablive.tech/software/autolink/) · part of [AB LIVE Software](https://ablive.tech/software/) by [Alex Bloch](https://ablive.tech/)

Automatically links **vMix GT title fields** to a **Google Sheet, Excel / CSV file or JSON feed**, with no clicking through vMix's Data Sources manager field by field.

AutoLink reads every title input in vMix, works out which column and row each field belongs to from its name, and sends the values through the vMix Web API. Turn on **Live** and every change in the sheet goes to air by itself.

## How matching works

| Field name in the GT | Linked to |
|---|---|
| `PLAYER 3`, `Player_3`, `3 PLAYER`, `Player3` | column **Player**, data row **3** |
| `Headline` | column **Headline**, data row **1** |
| `PLAYER 1` in a two-column *Field / Value* sheet | the row whose first column says `PLAYER 1` |

- Column names are matched loosely. Case, spaces and punctuation don't matter, and common synonyms count: *Pos = Position = Place = Rank*, *Player = Name = Runner*, *Time = Best Time*, and so on.
- Prefixed and camelCase column names work too: `LB_Name`, `LB_BestTime` and `homeScore` are read as *Name*, *Best Time* and *Score*.
- When a feed has several sets of the same columns, AutoLink keeps a title's fields in one set. The Screwball Scramble `output.json` has `LB_` (leaderboard) and `C_` (current player), and the leaderboard set is picked automatically. Change it with **Columns** in the title's header.
- AutoLink picks the tab or table that matches the most fields. You can switch it per title.
- Fields numbered from `0` are detected.
- **Row offset** pages a board. With an offset of 10, field `PLAYER 1` shows row 11.
- Any field can be overridden by hand: **Cell** (column + row), **Lookup** (by key in the first column), **Text** (fixed) or **Skip**. Hand-set links are kept.
- Rows past the end of the data clear the field, so a 10-line board with 7 entries shows 7.
- Image fields — image layers (`.Source`) and shapes filled with a picture (`.Fill.Bitmap`) — are sent with `SetImage`, so the cell should hold a file path or URL.

## Data sources

- **Google Sheet**: paste the link. The sheet must be shared as *Anyone with the link → Viewer*. It's polled every 2–60 s (your choice).
- **Excel / CSV**: open the file. It reloads the moment you save it.
- **JSON**: a file or a URL, such as the Screwball Scramble controller feed. Arrays of objects become tables (nested keys like `player.name` work). Loose values become a one-row `values` table.

Numbers keep the formatting you see in the sheet: times like `01:23.45`, dates, decimals, percentages.

## vMix setup

1. In vMix, open **Settings → Web Controller** and tick **Enable** (port 8088).
2. In AutoLink, enter the vMix PC's address (`127.0.0.1` on the same machine) and click **Connect**.

AutoLink only talks to vMix over the network, so it runs on **Windows or Mac**. Prepare links on a Mac and drive the vMix PC from there.

### Offline set-up

**Open vMix project…** reads a `.vmix` or `.vmixZip` without vMix running and lists every title and field, so you can link everything in advance. Links are saved per title name and apply as soon as you connect to vMix with that project open. **Export / Import** moves them between machines.

## Roadmap

- **v2: write links into the `.vmix` project.** Adds native vMix Data Source bindings to the project file, so vMix updates itself without AutoLink running.

## Download

Every push to `main` builds the Mac (universal `.dmg`) and Windows (installer + portable `.exe`) apps. A new `version` in `package.json` publishes them on the [Releases](../../releases) page. The app updates itself: it checks when it starts and every 4 hours, downloads in the background, and installs when you close it or press **Restart now** (Mac, Windows installer and portable). It never restarts on its own. See [SIGNING.md](SIGNING.md) for code signing.

## Development

```bash
npm install
npm start       # run the app
npm test        # matcher, number formats, project reader, vMix API, and an end-to-end run against a mock vMix
```

`src/matcher.js` is the auto-matching, `src/vmix.js` the Web API client, `src/project.js` the `.vmix` / `.vmixZip` reader, and `src/sources.js` + `src/xlsx.js` + `src/numfmt.js` the data sources.
