# Finch

A lightweight, native macOS (Apple Silicon) desktop app for biostatistics and publication-quality scientific graphs, built around a simple workflow:
data tables → results → graphs → multi-panel layouts.

Built with Tauri v2, React 18, TypeScript, Tailwind, Zustand, and a custom D3 + React SVG graph engine.
<img width="1552" height="1011" alt="Screenshot 2026-12-08 at 2 42 22 PM" src="https://github.com/user-attachments/assets/a107ed81-2d3f-4e05-80e6-cf6673667047" />

## Using the app

* **Welcome screen**: create an XY, Column, Grouped, Contingency or Survival table, or open one of the four tutorial data sets.
* **Navigator** (left): Data, Notes, Results, Graphs, Layouts. Double-click to rename; hover for the delete button.
* **Data grid**: type to enter values; Enter/Tab to move; ⌘C/⌘V copy and paste with Excel or Numbers; right-click → *Exclude value* (shown struck through in blue italics, ignored by analyses and graphs).
* **Analyze** (toolbar): t tests, Mann-Whitney, Wilcoxon, one-way / RM ANOVA (Tukey, Dunnett, Šídák, Bonferroni, Fisher), Kruskal-Wallis + Dunn, Friedman, two-way ANOVA, correlation, linear and nonlinear regression, Fisher / chi-square, Kaplan-Meier + log-rank.
  Results recalculate automatically when the data change.
* **Fit Curve**: 4PL / 3PL dose-response, Michaelis-Menten, one-phase decay and association, straight line; optional interpolation of unknowns.
* **Graphs**: use the right-hand inspector (Format Graph / Format Axes / Brackets). **P values** in the toolbar draws significance brackets from the linked results. Drag a bracket vertically to move it; double-click to delete it.
* **Rich text** in titles: `CO_{2}` gives a subscript, `10^{6}` a superscript.
* **Layouts**: place graphs on a Letter or A4 page. Drag to move, use the corner handle to resize, and panels snap to guides. Panel labels A, B, C… are added automatically.
* **Export**: SVG (vector), PDF (vector, standard fonts), PNG at 600 DPI.
* **Files**: ⌘S saves a `.finch` project (JSON; older `.statplot` files still open). Import reads CSV / TSV / XLSX; data tables export to CSV / XLSX.

## Development

```bash
npm install
npm test               # Vitest: statistics engine vs. R reference values + app integration tests
npm run tauri dev      # run the desktop app with hot reload
npm run tauri build -- --target aarch64-apple-darwin   # .app + .dmg
```

The statistics reference fixture (`src/stats/__tests__/reference.json`) is generated from R
(`stats`, `survival`, `car`, `mvtnorm`) by `Rscript scripts/generate_reference.R`.

## Statistical notes

* Percentiles and quartiles use the (n+1)p method (R type 6).
* Tukey p values are exact studentized-range integrals. Dunnett p values are exact many-to-one multivariate-t integrals.
* Two-way ANOVA uses Type III sums of squares, which equal Type I for balanced designs.
* Mann-Whitney and Wilcoxon give exact p values for small samples, including ties, by enumeration; larger samples use a normal approximation with continuity correction.
* Nonlinear regression uses Levenberg-Marquardt with analytic Jacobians. Confidence intervals are asymptotic (symmetric); EC50/IC50 intervals come from the LogEC50 interval and are therefore asymmetric.
* Kaplan-Meier confidence limits use the log-log transform; the hazard ratio is reported by both the log-rank and Mantel-Haenszel methods.

## License

Copyright © 2026 deffenbaugh

Finch is free software: you can redistribute it and/or modify it under the terms of the
GNU General Public License, version 3, as published by the Free Software Foundation.
See [LICENSE](LICENSE) for the full text.

Finch is distributed in the hope that it will be useful, but **WITHOUT ANY WARRANTY**; without even the
implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. Results should be checked
before they are relied on for publication, clinical, or regulatory decisions.

The copyright holder may also offer Finch under other licenses, including commercial licenses.

### Contributing

Contributions are welcome. By submitting a pull request you agree that your contribution may be
distributed under the GPL-3.0 and also under any other license, including commercial licenses,
that the copyright holder chooses for Finch.
