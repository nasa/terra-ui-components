//
// Manual-only script to rebuild src/components/plot/vendor/plotly-terra.min.js
// (--traces scatter,scattergl,bar), pinned to a specific plotly.js release tag.
// Not run by `npm run build`, `npm test`, or CI.
//
// Env vars:
//   PLOTLY_VERSION   Plotly.js git tag to clone and build (default: v4.3.0)
//   PLOTLY_REPO_DIR  Path to an existing plotly.js checkout (skips clone/npm ci)
//
// See src/components/plot/vendor/README.md for full details.
//

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PLOTLY_VERSION = process.env.PLOTLY_VERSION ?? 'v4.3.0'
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..')
const TARGET_PATH = path.join(
    REPO_ROOT,
    'src/components/plot/vendor/plotly-terra.min.js'
)

let tempDir = ''

try {
    let plotlyDir = process.env.PLOTLY_REPO_DIR

    if (!plotlyDir) {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotly-terra-'))
        plotlyDir = path.join(tempDir, 'plotly.js')

        console.log(`Cloning plotly.js (${PLOTLY_VERSION}) into ${plotlyDir}...`)
        execFileSync(
            'git',
            [
                'clone',
                '--branch',
                PLOTLY_VERSION,
                '--depth',
                '1',
                'https://github.com/plotly/plotly.js.git',
                plotlyDir,
            ],
            { stdio: 'inherit' }
        )
        execFileSync('npm', ['ci'], { cwd: plotlyDir, stdio: 'inherit' })
    }

    console.log('Building custom Plotly bundle (scatter,scattergl,bar)...')
    execFileSync(
        'npm',
        [
            'run',
            'custom-bundle',
            '--',
            '--traces',
            'scatter,scattergl,bar',
            '--out',
            'terra',
        ],
        { cwd: plotlyDir, stdio: 'inherit' }
    )

    fs.mkdirSync(path.dirname(TARGET_PATH), { recursive: true })
    fs.copyFileSync(path.join(plotlyDir, 'dist/plotly-terra.min.js'), TARGET_PATH)
    console.log(`Wrote custom bundle to ${TARGET_PATH}`)
} finally {
    if (tempDir && fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true })
    }
}
