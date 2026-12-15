function decodeXmlEntities(str: string): string {
    const doc = new DOMParser().parseFromString(str, 'text/html')
    return doc.body.textContent ?? str
}

export type GibsRamp = {
    title?: string
    bins: string[]
    rampStartPct: number
    rampEndPct: number
    rampTopPct: number
    rampBottomPct: number
}

export type GibsLegendData = {
    ramps: GibsRamp[]
    bins: string[]
    rampStartPct: number
    rampEndPct: number
    rampTopPct: number
    rampBottomPct: number
}

function parseTransformedY(
    el: Element,
    viewBoxHeight: number
): { topPct: number; bottomPct: number } {
    const rawY = Number(el.getAttribute('y')) || 0
    const rawH = Number(el.getAttribute('height')) || 0
    const transform = el.getAttribute('transform') || ''

    const scaleMatch = transform.match(
        /scale\s*\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/
    )
    const transMatch = transform.match(
        /translate\s*\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/
    )

    let y1 = rawY
    let y2 = rawY + rawH
    if (transMatch) {
        const ty = Number(transMatch[2]) || 0
        y1 += ty
        y2 += ty
    }
    if (scaleMatch) {
        const sy = Number(scaleMatch[2] ?? scaleMatch[1]) || 1
        y1 *= sy
        y2 *= sy
    }
    const top = Math.min(y1, y2)
    const bottom = Math.max(y1, y2)
    return {
        topPct: Math.max(0, Math.min(1, top / viewBoxHeight)),
        bottomPct: Math.max(0, Math.min(1, bottom / viewBoxHeight)),
    }
}

function findCommentText(node: Node): string {
    for (const child of node.childNodes) {
        if (child.nodeType === 8 && child.textContent?.trim()) {
            return child.textContent.trim()
        }
        const found = findCommentText(child)
        if (found) {
            return found
        }
    }
    return ''
}

function extractCandidateTitles(doc: Document): Array<{ text: string; y: number }> {
    const candidateTitles: Array<{ text: string; y: number }> = []
    doc.querySelectorAll('g[id^="text_"]').forEach(el => {
        let text = findCommentText(el)
        if (!text) {
            const textEl = el.querySelector('text')
            text = textEl?.textContent?.trim() ?? el.textContent?.trim() ?? ''
        }
        if (text) {
            const decoded = decodeXmlEntities(text)
            // Exclude numeric ticks and common unit strings
            const isTick = /^[\d.\s&#;≥\-><+%/]+$/.test(decoded)
            const isCommonUnit = /^(mm\/hr|K|%|degC|m|m\/s|hPa|kg\/m\^2)$/i.test(
                decoded
            )
            if (!isTick && !isCommonUnit) {
                const transform =
                    el.getAttribute('transform') ??
                    el.querySelector('g')?.getAttribute('transform') ??
                    el.parentElement?.getAttribute('transform') ??
                    ''
                const transMatch = transform.match(
                    /translate\s*\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/
                )
                const y = transMatch ? Number(transMatch[2]) || 0 : 0
                candidateTitles.push({ text: decoded, y })
            }
        }
    })
    return candidateTitles
}

/**
 * Extracts raw scientific bin values and horizontal ramp boundaries from NASA GIBS SVGs.
 * Supports multi-axis SVGs (such as GPM IMERG Precipitation Rate with Rain Rate & Snow Rate).
 *
 * GIBS Matplotlib SVGs store colormap bin ranges in hidden `<g id="tooltip_i">` groups
 * and place the color gradient inside embedded `<image>` or `<rect>` strips inset
 * from the SVG's viewBox edges by left/right tick label margins.
 * This parser operates purely in-memory and never injects or executes the SVG in the DOM.
 */
export function extractGibsLegendData(rawSvg: string): GibsLegendData {
    const defaultRamp: GibsRamp = {
        bins: [],
        rampStartPct: 0,
        rampEndPct: 1,
        rampTopPct: 0.3474,
        rampBottomPct: 0.5474,
    }

    let doc: Document
    try {
        doc = new DOMParser().parseFromString(rawSvg, 'image/svg+xml')
        if (doc.querySelector('parsererror')) {
            return {
                ramps: [defaultRamp],
                ...defaultRamp,
            }
        }
    } catch {
        return {
            ramps: [defaultRamp],
            ...defaultRamp,
        }
    }

    const viewBoxAttr = doc.querySelector('svg')?.getAttribute('viewBox')
    let viewBoxWidth = 0
    let viewBoxHeight = 0
    if (viewBoxAttr) {
        const parts = viewBoxAttr
            .trim()
            .split(/[\s,]+/)
            .map(Number)
        if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
            viewBoxWidth = parts[2]
            viewBoxHeight = parts[3]
        }
    }

    const allTips: string[] = []
    let idx = 0
    while (true) {
        const tooltip = doc.getElementById(`tooltip_${idx}`)
        if (!tooltip) {
            break
        }

        let val: string | undefined
        for (const node of tooltip.childNodes) {
            if (node.nodeType === 8) {
                const text = node.textContent?.trim()
                if (text) {
                    val = text
                    break
                }
            }
        }
        if (!val) {
            const textEl = tooltip.querySelector('text')
            if (textEl?.textContent?.trim()) {
                val = textEl.textContent.trim()
            }
        }
        if (val) {
            allTips.push(decodeXmlEntities(val))
        }
        idx++
    }

    // Fallback for standard SVGs with <rect><title> elements
    if (allTips.length === 0) {
        doc.querySelectorAll('rect').forEach(rect => {
            const title =
                rect.querySelector('title')?.textContent?.trim() ??
                rect.getAttribute('title')
            if (title) {
                allTips.push(decodeXmlEntities(title))
            }
        })
    }

    const candidateTitles = extractCandidateTitles(doc)
    const axes = Array.from(doc.querySelectorAll('g[id^="axes_"]'))
    const ramps: GibsRamp[] = []

    if (axes.length > 0) {
        axes.forEach((axis, axisIdx) => {
            const img = axis.querySelector('image')
            const rects = Array.from(axis.querySelectorAll('rect[onmouseover]'))
            let rampStartPct = 0
            let rampEndPct = 1
            let rampTopPct = 0.3474
            let rampBottomPct = 0.5474

            if (img && viewBoxWidth > 0 && viewBoxHeight > 0) {
                const x = Number(img.getAttribute('x')) || 0
                const width = Number(img.getAttribute('width')) || 0
                if (width > 0) {
                    rampStartPct = Math.max(0, Math.min(1, x / viewBoxWidth))
                    rampEndPct = Math.max(
                        rampStartPct,
                        Math.min(1, (x + width) / viewBoxWidth)
                    )
                }
                const yBounds = parseTransformedY(img, viewBoxHeight)
                rampTopPct = yBounds.topPct
                rampBottomPct = yBounds.bottomPct
            } else if (rects.length > 0 && viewBoxWidth > 0 && viewBoxHeight > 0) {
                const first = rects[0]
                const last = rects[rects.length - 1]
                const firstX = Number(first.getAttribute('x')) || 0
                const lastX = Number(last.getAttribute('x')) || 0
                const lastWidth = Number(last.getAttribute('width')) || 0
                rampStartPct = Math.max(0, Math.min(1, firstX / viewBoxWidth))
                rampEndPct = Math.max(
                    rampStartPct,
                    Math.min(1, (lastX + lastWidth) / viewBoxWidth)
                )
                const yBounds = parseTransformedY(first, viewBoxHeight)
                rampTopPct = yBounds.topPct
                rampBottomPct = yBounds.bottomPct
            }

            const bins: string[] = []
            rects.forEach(rect => {
                const match = rect
                    .getAttribute('onmouseover')
                    ?.match(/ShowTooltip\((\d+)\)/)
                if (match) {
                    const tipIdx = Number(match[1])
                    if (allTips[tipIdx]) {
                        bins.push(allTips[tipIdx])
                    }
                }
            })

            let finalBins = bins
            if (finalBins.length === 0) {
                if (axes.length > 1 && allTips.length > 0) {
                    const sliceSize = Math.floor(allTips.length / axes.length)
                    const start = axisIdx * sliceSize
                    const end =
                        axisIdx === axes.length - 1
                            ? allTips.length
                            : start + sliceSize
                    finalBins = allTips.slice(start, end)
                } else {
                    finalBins = allTips
                }
            }

            const rampY = rampTopPct * viewBoxHeight
            let bestTitle: string | undefined
            let bestDist = Infinity
            candidateTitles.forEach(c => {
                const dist = Math.abs(c.y - rampY)
                if (dist < bestDist) {
                    bestDist = dist
                    bestTitle = c.text
                }
            })

            ramps.push({
                title: bestTitle,
                bins: finalBins,
                rampStartPct,
                rampEndPct,
                rampTopPct,
                rampBottomPct,
            })
        })
    } else {
        const images = Array.from(doc.querySelectorAll('image'))
        if (images.length > 1 && viewBoxWidth > 0 && viewBoxHeight > 0) {
            images.forEach((img, imgIdx) => {
                const x = Number(img.getAttribute('x')) || 0
                const width = Number(img.getAttribute('width')) || 0
                let rampStartPct = 0
                let rampEndPct = 1
                if (width > 0) {
                    rampStartPct = Math.max(0, Math.min(1, x / viewBoxWidth))
                    rampEndPct = Math.max(
                        rampStartPct,
                        Math.min(1, (x + width) / viewBoxWidth)
                    )
                }
                const yBounds = parseTransformedY(img, viewBoxHeight)
                const sliceSize = Math.floor(allTips.length / images.length)
                const start = imgIdx * sliceSize
                const end =
                    imgIdx === images.length - 1 ? allTips.length : start + sliceSize
                const bins = allTips.slice(start, end)

                const rampY = yBounds.topPct * viewBoxHeight
                let bestTitle: string | undefined
                let bestDist = Infinity
                candidateTitles.forEach(c => {
                    const dist = Math.abs(c.y - rampY)
                    if (dist < bestDist) {
                        bestDist = dist
                        bestTitle = c.text
                    }
                })

                ramps.push({
                    title: bestTitle,
                    bins,
                    rampStartPct,
                    rampEndPct,
                    rampTopPct: yBounds.topPct,
                    rampBottomPct: yBounds.bottomPct,
                })
            })
        } else {
            let rampStartPct = 0
            let rampEndPct = 1
            let rampTopPct = 0.3474
            let rampBottomPct = 0.5474

            const img = doc.querySelector('image')
            if (img && viewBoxWidth > 0 && viewBoxHeight > 0) {
                const x = Number(img.getAttribute('x')) || 0
                const width = Number(img.getAttribute('width')) || 0
                if (width > 0) {
                    rampStartPct = Math.max(0, Math.min(1, x / viewBoxWidth))
                    rampEndPct = Math.max(
                        rampStartPct,
                        Math.min(1, (x + width) / viewBoxWidth)
                    )
                }
                const yBounds = parseTransformedY(img, viewBoxHeight)
                rampTopPct = yBounds.topPct
                rampBottomPct = yBounds.bottomPct
            } else if (viewBoxWidth > 0 && viewBoxHeight > 0) {
                const rects = doc.querySelectorAll('rect[onmouseover]')
                if (rects.length > 0) {
                    const first = rects[0]
                    const last = rects[rects.length - 1]
                    const firstX = Number(first.getAttribute('x')) || 0
                    const lastX = Number(last.getAttribute('x')) || 0
                    const lastWidth = Number(last.getAttribute('width')) || 0
                    rampStartPct = Math.max(0, Math.min(1, firstX / viewBoxWidth))
                    rampEndPct = Math.max(
                        rampStartPct,
                        Math.min(1, (lastX + lastWidth) / viewBoxWidth)
                    )
                    const yBounds = parseTransformedY(first, viewBoxHeight)
                    rampTopPct = yBounds.topPct
                    rampBottomPct = yBounds.bottomPct
                }
            }

            let bestTitle: string | undefined
            if (candidateTitles.length > 0) {
                bestTitle = candidateTitles[0].text
            }

            ramps.push({
                title: bestTitle,
                bins: allTips,
                rampStartPct,
                rampEndPct,
                rampTopPct,
                rampBottomPct,
            })
        }
    }

    const primaryRamp = ramps[0] ?? defaultRamp
    return {
        ramps,
        bins: primaryRamp.bins,
        rampStartPct: primaryRamp.rampStartPct,
        rampEndPct: primaryRamp.rampEndPct,
        rampTopPct: primaryRamp.rampTopPct,
        rampBottomPct: primaryRamp.rampBottomPct,
    }
}
