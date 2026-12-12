# Finch

A lightweight, native macOS (Apple Silicon and Intel) desktop app for biostatistics and publication-quality scientific graphs, built around a simple workflow:
data tables → results → graphs → multi-panel layouts.

For a complete overview of the application & project updates, please view [our website](https://deffenbaugh.github.io/finch-website/).

Built with Tauri v2, React 18, TypeScript, Tailwind, Zustand, and a custom D3 + React SVG graph engine.
<img width="1552" height="1011" alt="Screenshot 2026-12-08 at 2 42 22 PM" src="https://github.com/user-attachments/assets/a107ed81-2d3f-4e05-80e6-cf6673667047" />

## Using the app

* **Welcome screen**: create an XY, Column, Grouped, Contingency, Survival, Nested or Multiple-variables table, start from a template, or open one of the 21 tutorial data sets.
* **Navigator** (left): Data, Notes, Results, Graphs, Layouts. Double-click to rename; hover for the delete button.
* **Data grid**: type to enter values; Enter/Tab to move; ⌘C/⌘V copy and paste with Excel or Numbers; right-click → *Exclude value* (shown struck through in blue italics, ignored by analyses and graphs).
* **Analyze** (toolbar): t tests, Mann-Whitney, Wilcoxon, one-way / RM ANOVA (Tukey, Dunnett, Šídák, Bonferroni, Fisher), Kruskal-Wallis + Dunn, Friedman, two-way ANOVA (also repeated measures, including time courses on XY tables), mixed-effects models (random intercepts and slopes; logistic and Poisson), correlation, linear and nonlinear regression, Fisher / chi-square, Kaplan-Meier + log-rank, Cox regression and more.
  Results recalculate automatically when the data change.
* **Help with choosing and reporting**: a "Which test should I use?" guide, a live checker for common mistakes (for example repeated measurements analyzed as independent), a methods paragraph with references, sample-size planning for the next experiment, and **Show R code** for every analysis so the numbers can be checked in R.
* **Fit Curve**: 4PL / 3PL dose-response, Michaelis-Menten, one-phase decay and association, straight line; optional interpolation of unknowns.
* **Graphs**: use the right-hand inspector (Format Graph / Format Axes / Brackets). **P values** in the toolbar draws significance brackets from the linked results; when several analyses compare the same groups, Finch asks which one to use. Drag a bracket vertically to move it; double-click to delete it. Each group keeps the same color in every graph.
* **Rich text** in titles: `CO_{2}` gives a subscript, `10^{6}` a superscript.
* **Layouts**: place graphs on a Letter or A4 page. Drag to move, use the corner handle to resize, and panels snap to guides. Panel labels A, B, C… are added automatically.
* **Export**: SVG (vector), PDF (vector, standard fonts), PNG at 600 DPI, TIFF, PowerPoint and Word. Journal presets set figure width, text size and font, and a checker flags text or lines that would be too small.
* **Data**: import reads CSV / TSV / XLSX in wide or long format (one row per observation), and plate-reader files with a plate map. Calculated tables (normalize, log, subtract a control…) stay linked to their source table. A project can be reused on new data, keeping its analyses and graphs.
* **Files**: ⌘S saves a `.finch` project (JSON). Every edit is recorded in the change history (Tools ▸ Change History), which is saved with the project. Data tables export to CSV / XLSX, also in long format for R.

## Development

```bash
npm install
npm test               # Vitest: statistics engine vs. R reference values + app integration tests
npm run test:ui        # build, then click through the app in headless Chrome (scripts/ui-tests.mjs)
npm run tauri dev      # run the desktop app with hot reload
npm run tauri build -- --target universal-apple-darwin   # .app + .dmg for Apple Silicon and Intel (needs rustup with the x86_64-apple-darwin target)
```

Release builds also sign an update package for the in-app updater, which needs the maintainer's private key
(`TAURI_SIGNING_PRIVATE_KEY`). To build without it, add
`--config '{"bundle":{"createUpdaterArtifacts":false}}'` to the build command.

The statistics reference fixture (`src/stats/__tests__/reference.json`) is generated from R
(`stats`, `survival`, `car`, `mvtnorm`) by `Rscript scripts/generate_reference.R`; mixed-model references
(`lme4`, `lmerTest`) by `src/stats/__tests__/reference-mixed.R`. The test suite also runs each analysis's
generated R script and compares the numbers with Finch's.

## Statistical notes

* Percentiles and quartiles use the (n+1)p method (R type 6).
* Tukey p values are exact studentized-range integrals. Dunnett p values are exact many-to-one multivariate-t integrals.
* Two-way ANOVA uses Type III sums of squares, which equal Type I for balanced designs. When every cell has data they are computed in closed form (as tests of unweighted marginal means), so large tables are fast; designs with empty cells use the regression method.
* Mann-Whitney and Wilcoxon give exact p values for small samples, including ties, by enumeration; larger samples use a normal approximation with continuity correction.
* Nonlinear regression uses Levenberg-Marquardt with analytic Jacobians. Confidence intervals are asymptotic (symmetric); EC50/IC50 intervals come from the LogEC50 interval and are therefore asymmetric.
* Kaplan-Meier confidence limits use the log-log transform; the hazard ratio is reported by both the log-rank and Mantel-Haenszel methods.
* Linear mixed models are fit by REML with Satterthwaite degrees of freedom (as lmerTest); generalized (logistic, Poisson) mixed models use the Laplace approximation with Wald tests (as lme4's glmer).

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
