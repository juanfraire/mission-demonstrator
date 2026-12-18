# Content pack

Two JSON files for the online demonstrator, checked on 2026-12-15.

## `links.json`

Keys `contacts`, `energy`, `routing`, `reliability`, `security`, `scenario`, and `extras`.
`extras` is itself an object with the keys `lora`, `counter` and `bpv7`, each of the same shape as the other entries.

Fields:

- `model`, `d45`: the model title and entry number in D4.5 "Artifact: MOTS Library" (`d45-final.pdf`, v1.0, 2026-11-20). `reliability` covers #4 and #5, `security` covers #10 and #11 (the demonstrator analyses the #10 tree with the #11 library). `scenario` has no D4.5 entry (`null`).
- `partners`: as in Table "D4.5 models in the demonstrator" of `deliverable/d46.tex`. For `scenario`, the affiliations of the paper's authors.
- `summary`: written from the model descriptions in D4.5 and the component sections of `d46.tex`.
- `links[].year`: `null` where the resource has no publication year (the CPD repository and hosted instance, the Fandango website).

Verification of the links, per kind:

- **Deliverable PDFs** (`mission-project.eu/deliverables/…`, D1.3, D2.3, D2.5, D3.3, D3.4, D4.5) and the ETAPS 2026 slides (`mission-project.eu/etaps2026/Noll_FTA.pdf`): HTTP 200 on 2026-12-15; the same files sit in `0000-website/mission-web/_deliverables/` of the project archive, and the URLs match the ones D4.5 itself cites.
- **DOIs**: each resolved through `doi.org`. Springer, Elsevier, RFC Editor, RWTH and USU landing pages returned 200. IEEE (TCAD 2020, SMC-IT 2021, WiSEE 2025) returned 202 from `ieeexplore.ieee.org`, and ACM (TOSEM 2026) returned 403 to scripted requests; for those the DOI handle was checked through the `doi.org` handle API and the ACM title through Crossref.
- **Zenodo**: the site blocks scripted page requests (403), so both records were checked through the Zenodo search API. `10.5281/zenodo.18507793` is the concept DOI of record 18507794, "Uncertainty-Aware Routing in Delay-Tolerant Networks: Artifact and Reproducibility Package" (2026-02-06, MIT). `10.5281/zenodo.14193935` is the concept DOI of record 14193936, the cATM reproduction package (2024-11-20, MIT); D4.5 cites the concept DOI, `models/d45/README.md` the record.
- **HAL** records (`hal-04762695`, `hal-05413586`, `hal-04749023`): HTTP 200, and title and document type checked through the HAL API.
- **arXiv** (2309.09231, 2608.10521), the CPD GitLab repository, the hosted CPD instance and the Fandango site: HTTP 200.

Left out: the D4.6 deliverable itself (not yet on mission-project.eu), and the submitted papers without a public copy (Fraire and Madoery's light-time-corrected contact plans, cited in D4.5 for #6). D4.5 is public at https://mission-project.eu/deliverables/d45-artifact-mots-library.pdf; it is linked under `extras.lora` and `extras.bpv7` because their model files exist only as attachments of that PDF, and may also serve as one link for the whole library.

## `glossary.json`

One entry per node id of `web/data/attacktree.json` (15 gates, 18 basic steps, 33 in all).

- **Names** come from Table 2 "Abbreviations for the CubeSAT AT in Fig. 6" of Nicoletti, Lopuhaä-Zwakenberg, Hahn, Stoelinga, "ATM: a Logic for Quantitative Security Properties on Attack Trees", arXiv:2309.09231 (v1 and v2 checked, identical table). This is the UT paper that adapted the tree of Falco et al. (SMC-IT 2021) into the single tree of `CubeSAT.galileo`; D4.5 cites it for model #10. Figure 6 of that paper has the same node ids and structure as `CubeSAT.galileo`. The names keep the paper's abbreviated wording ("Config.", "Creds", "Recon."); only "CubeSAT" is normalised to "CubeSat" and one typo ("Vulnerabilties") corrected.
- **Descriptions** combine the name, the gate type and children from `CubeSAT.galileo`, and the case-study text of Sec. 1 and Sec. 4 of the same paper. For `Sh` (Shodan) and `Nm` (NMAP) the paper gives only the tool name; the descriptions add what the tool is.
- **`DUC`**: Table 2 prints "Command for Upload" with the abbreviation "EV", which is also used for "Exploit Vulnerabilities". "Command for Upload" sits in the Exploit group of the table, and in Fig. 6 and `CubeSAT.galileo` the Exploit gate has exactly two children, `UMS` (listed) and `DUC` (not listed). The name is therefore assigned to `DUC`, and the `source` field says so. No document found expands the letters D-U-C.
- D4.5 gives no expansions. The Falco et al. paper (IEEE, paywalled) was not consulted; the abbreviations used in the tree are those of the ATM paper.
