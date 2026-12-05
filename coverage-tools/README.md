# Wordle Luna authored browser coverage

From the repository root with Node.js 24:

    npm ci --ignore-scripts
    npm ci --prefix coverage-tools --ignore-scripts
    npm exec --prefix coverage-tools -- playwright install chromium --only-shell
    npm run --prefix coverage-tools report

The test runner binds to an ephemeral loopback port, loads the game's HTML, styles, and pinned word bank, and instruments the sole authored runtime source, game.ts. Generated game.js and the third-party word list are not counted. Seven independent Chromium sessions use a fixed date and isolated state to exercise keyboard and on-screen controls, hard-mode clues, stats, preferences, loss recovery, sharing outcomes, and unavailable storage. Native sharing and clipboard outcomes are injected as test doubles, not sent to external apps. The scripts do not open a visible browser or modify the shipped files.

Set PLAYWRIGHT_CHROMIUM_EXECUTABLE to use an existing matching Chromium headless shell, or COVERAGE_OUTPUT to save the summary to a chosen path. Coverage is report-only with no percentage gate. GitHub's existing Pages checks do not run this additional report.
