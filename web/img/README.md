# Images

Sources are given relative to the project archive
`My Drive/proyects/2020-03-rise-mission/` (Juan Fraire's Google Drive) unless stated otherwise.

## Brand colours (read from the logo SVGs)

| Colour | Use in the logo |
|---|---|
| `#ff5435` | the disc with the rocket mark (the only brand colour) |
| `#000000` | the MISSION wordmark on light backgrounds (`mission-logo-final.svg`, light variants) |
| `#ffffff` | the wordmark on dark backgrounds, and the disc that shows through the cut-outs of the mark |

The wordmark is set in the font "a Atmospheric" (`0000-mission-logo/a-atmospheric-font.zip`), already converted to outlines in every SVG, so no font is needed to render them.

## Files

| File | Source | Processing | Licence / reuse |
|---|---|---|---|
| `mission-logo-white.svg` | `0000-mission-logo/mission-logo-black-bkgnd.svg` (the project's own light-on-dark variant: white wordmark, `#ff5435` mark, transparent background) | Copied byte for byte. | MISSION project logo (source files dated December 2021). No licence file exists in the logo folder; it is the project's own mark, for identifying MISSION. |
| `mission-logo.svg` | Same file as above | Only change: the fill of the seven wordmark paths set from `#ffffff` to `#000000`, the wordmark colour of the light variant in `0000-mission-logo/mission-logo-final.svg` (which holds four variants on cards, light and dark, with and without text). Geometry untouched; the result matches the light variant of `mission-logo-final.svg` and the `mission-logo.pdf` used in the deliverables. | As above. |
| `mission-logo.png` | `mission-logo.svg` | Rendered with `rsvg-convert -w 600`: 600 x 369 px, RGBA, transparent background. | As above. |
| `eu-emblem.svg` | `deliverable/eu.pdf` of this repository (the flag used in the footer of the MISSION deliverables) | Converted with `pdftocairo -svg`; the viewBox cropped to the flag rectangle (130.68 x 87.12 pt, ratio 3:2) to remove the thin margin of the PDF page. | EU emblem. The European Commission allows its use by EU-funded projects to acknowledge funding, next to a statement such as "funded by the European Union" / the H2020 MSCA grant number 101008233; it must not be altered. Note: the colours in `eu.pdf` are `#074ea2` (blue) and `#fff200` (yellow), close to but not the official values (Reflex Blue, web `#003399`, and Process Yellow, web `#ffcc00`). Kept as in the deliverables; replace with the official file from the European Commission's emblem page if exact colours matter. |
| `paper-comnet2024.jpg` | HAL `hal-04762695`, file `main-hal-science.pdf`, downloaded on 2026-12-15 from https://hal.science/hal-04762695/file/main-hal-science.pdf (deposited 2024-10-31) | Page 2 of the HAL PDF (page 1 is the HAL cover sheet), which is the first page of the paper. Rendered with `pdftocairo -scale-to-y 1200`, flattened on white, JPEG quality 90: 928 x 1200 px. | Version: **author-generated version** (acmart layout, letter size), not the Elsevier typeset version; its footer reads "This document is an author-generated version of a publication in Computer Networks 255 (2024). DOI: 10.1016/j.comnet.2024.110874". HAL licence field: HAL standard deposit authorisation (no Creative Commons licence), so show it as a thumbnail that links to the DOI or the HAL record. The authors' local copy of the deposited file (20 pages, without the HAL cover sheet) is `My Drive/stk/2024-02-stk-sare-invap/main-hal-science.pdf`. |
