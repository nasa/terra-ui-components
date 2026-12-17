import type { ComplexAttributeConverter } from 'lit'
import { isPlainObject } from '../utilities/object.js'

/**
 * Parses a JSON-encoded HTML attribute into an array, returning `fallback` and
 * logging a warning on malformed syntax or non-array values so invalid markup
 * degrades safely instead of breaking component initialization.
 */
export function jsonArrayConverter<T>(
    fallback: T[],
    label: string,
    source = 'Component'
): ComplexAttributeConverter<T[]> {
    return {
        fromAttribute(value: string | null): T[] {
            if (!value) {
                return fallback
            }

            try {
                const parsed = JSON.parse(value)
                if (Array.isArray(parsed)) {
                    return parsed as T[]
                }

                console.warn(
                    `${source} expected a JSON array for "${label}", received ${typeof parsed}.`
                )
            } catch (error) {
                console.warn(
                    `${source} failed to parse "${label}" JSON attribute: ${error instanceof Error ? error.message : String(error)}`
                )
            }

            return fallback
        },
    }
}

/**
 * Parses a JSON-encoded HTML attribute into a plain object, returning `undefined`
 * and logging a warning on malformed syntax or non-object values (including arrays
 * and `null`).
 */
export function jsonObjectConverter<T extends object>(
    label: string,
    source = 'Component'
): ComplexAttributeConverter<T | undefined> {
    return {
        fromAttribute(value: string | null): T | undefined {
            if (!value) {
                return undefined
            }

            try {
                const parsed = JSON.parse(value)
                if (isPlainObject(parsed)) {
                    return parsed as T
                }

                console.warn(
                    `${source} expected a JSON object for "${label}", received ${Array.isArray(parsed) ? 'array' : typeof parsed}.`
                )
            } catch (error) {
                console.warn(
                    `${source} failed to parse "${label}" JSON attribute: ${error instanceof Error ? error.message : String(error)}`
                )
            }

            return undefined
        },
    }
}
