import type TerraButton from '../components/button/button.component.js'
import type TerraInput from '../components/input/input.component.js'
import { getTabbableBoundary } from './tabbable.js'

/**
 * Utilities for resolving the interactive control inside arbitrary slotted trigger elements across
 * light and shadow DOM boundaries.
 *
 * TODO: Refactor <terra-tooltip> (especially variant="popover" and its <slot aria-describedby>
 * workaround) to reuse this utility for slotted trigger accessibility.
 */

export type ElementWithAriaElements = Element & {
    ariaLabelledByElements?: readonly Element[] | null
}

export type AccessibleTriggerResolution = {
    host: HTMLElement
    target: HTMLElement
}

/**
 * Synchronously resolves the inner interactive element for a slotted trigger when shadow DOM
 * controls are already rendered (for example, hover listener binding and focus management).
 */
export function getTriggerTargetElement(triggerElement: HTMLElement): HTMLElement {
    const tag = triggerElement.tagName.toLowerCase()
    if (tag === 'terra-button') {
        return (triggerElement as TerraButton).button ?? triggerElement
    }
    if (tag === 'terra-input') {
        return (triggerElement as TerraInput).input ?? triggerElement
    }
    return getTabbableBoundary(triggerElement).start ?? triggerElement
}

/**
 * Resolves the interactive control inside a slotted trigger element, handling custom-element
 * shadow controls, native controls, and wrapper containers.
 */
export async function resolveTriggerTarget(
    el: HTMLElement
): Promise<HTMLElement | null> {
    if ('updateComplete' in el && el.updateComplete instanceof Promise) {
        await el.updateComplete
    }

    const tag = el.tagName.toLowerCase()
    if (tag === 'terra-button') {
        return (el as TerraButton).button ?? null
    }
    if (tag === 'terra-input') {
        return (el as TerraInput).input ?? null
    }
    // Check native controls before tabbable traversal so a disabled outer control with focusable
    // children stays the target; require href on <a> so non-link anchors stay excluded.
    if (
        ['button', 'input', 'select', 'textarea'].includes(tag) ||
        (tag === 'a' && el.hasAttribute('href'))
    ) {
        return el
    }

    // Await descendant custom elements so their shadow DOM controls exist before resolving.
    for (const child of el.querySelectorAll('*')) {
        if (
            'updateComplete' in child &&
            (child as { updateComplete?: unknown }).updateComplete instanceof Promise
        ) {
            await (child as { updateComplete: Promise<unknown> }).updateComplete
        }
    }

    const nestedCustomTrigger = el.querySelector<HTMLElement>(
        'terra-button, terra-input'
    )

    if (nestedCustomTrigger) {
        const nestedTarget = await resolveTriggerTarget(nestedCustomTrigger)

        if (nestedTarget) {
            return nestedTarget
        }
    }

    return getTabbableBoundary(el).start
}

/**
 * Resolves the first interactive trigger control assigned to a slot along with its slotted host
 * element, optionally awaiting a wrapper component (such as `<terra-popup>`) first so slotted
 * triggers are present in the flat tree.
 */
export async function resolveAccessibleTrigger(
    slot: HTMLSlotElement | null | undefined,
    options?: { waitFor?: { updateComplete: Promise<unknown> } | null }
): Promise<AccessibleTriggerResolution | null> {
    if (options?.waitFor) {
        await options.waitFor.updateComplete
    }

    const assignedElements =
        (slot?.assignedElements({ flatten: true }) as HTMLElement[]) ?? []

    for (const el of assignedElements) {
        const target = await resolveTriggerTarget(el)

        if (target) {
            return { host: el, target }
        }
    }

    return null
}
