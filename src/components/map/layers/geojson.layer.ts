import type { Extent } from 'ol/extent.js'
import GeoJSON from 'ol/format/GeoJSON.js'
import VectorLayer from 'ol/layer/Vector.js'
import type { ProjectionLike } from 'ol/proj.js'
import VectorSource from 'ol/source/Vector.js'
import type { StyleFunction } from 'ol/style/Style.js'
import { Circle, Fill, Stroke, Style, Text } from 'ol/style.js'
import { isHarmonyUrl } from '../../../apis/harmony.api.js'
import type { CommonConfig } from './common.js'

/** A GeoJSON/OpenLayers geometry type a `GeoJsonStyle` can target via `byGeometryType`. */
export type GeoJsonGeometryType =
    | 'Point'
    | 'MultiPoint'
    | 'LineString'
    | 'MultiLineString'
    | 'Polygon'
    | 'MultiPolygon'
    | 'GeometryCollection'
    | 'Circle'

/**
 * A small, serializable (plain-JSON) style config for a GeoJSON layer
 */
export type GeoJsonStyle = {
    /** CSS color used for polygon fills and point circle fills. */
    fill?: string
    /** CSS color used for line/polygon outlines and point circle outlines. */
    stroke?: string
    /** Outline width in pixels. Defaults to OpenLayers' standard stroke width. */
    strokeWidth?: number
    /** Point circle radius in pixels. Defaults to 5. */
    radius?: number
    /** Name of a feature property to render as a text label. */
    label?: string
    /**
     * Per-geometry-type overrides, keyed by geometry type (e.g. `'Point'`,
     * `'LineString'`, `'Polygon'`). Any field left out of an override falls
     * back to this style's top-level `fill`/`stroke`/`strokeWidth`/`radius`/
     * `label` - so a single style config can color a mixed
     * `FeatureCollection` differently per geometry type, the way
     * [OpenLayers' own GeoJSON example](https://openlayers.org/en/latest/examples/geojson.html) does.
     */
    byGeometryType?: Partial<
        Record<GeoJsonGeometryType, Omit<GeoJsonStyle, 'byGeometryType'>>
    >
}

export type GeoJsonLayerConfig = CommonConfig & {
    type: 'geojson'
    /**
     * The GeoJSON to render
     */
    data: object | string | Blob | File
    /**
     * Coordinate projection of the source GeoJSON. Defaults to `'EPSG:4326'`
     * (longitude/latitude), per the GeoJSON spec (RFC 7946).
     */
    dataProjection?: ProjectionLike
    /** Optional serializable style config. If omitted, OpenLayers' default vector styling is used. */
    style?: GeoJsonStyle
    /**
     * If true, the map's view will be fit to the parsed features' extent
     * once loaded. Defaults to false, since fitting isn't always desirable
     * when multiple layers are present.
     */
    fitView?: boolean
}

export type GeoJsonLayerInfo = {
    layer: VectorLayer
    /** The parsed features' extent, in the map's view projection, when it could be determined. */
    extent?: Extent | null
    featureCount: number
}

export function layerRequiresAuthentication(config: GeoJsonLayerConfig): boolean {
    return typeof config.data === 'string' && isHarmonyUrl(config.data)
}

/**
 * Normalizes the `data` union into a parsed GeoJSON object:
 * - a plain object is used as-is.
 * - a `Blob`/`File` is read as text and parsed.
 * - a string is treated as a URL and fetched (attaching a bearer token for
 *   Harmony URLs, same convention as `geotiff.layer.ts`), then parsed.
 */
export async function resolveGeoJsonData(
    data: GeoJsonLayerConfig['data'],
    options?: { bearerToken?: string }
): Promise<object> {
    if (typeof data === 'object' && data !== null && !(data instanceof Blob)) {
        return data
    }

    let text: string

    if (data instanceof Blob) {
        text = await data.text()
    } else {
        const headers =
            options?.bearerToken && isHarmonyUrl(data)
                ? { Authorization: `Bearer ${options.bearerToken}` }
                : undefined

        const response = await fetch(data, headers ? { headers } : undefined)

        if (!response.ok) {
            throw new Error(
                `Failed to fetch GeoJSON from "${data}": ${response.status} ${response.statusText}`
            )
        }

        text = await response.text()
    }

    try {
        return JSON.parse(text)
    } catch (error) {
        throw new Error(`Failed to parse GeoJSON: ${(error as Error).message}`)
    }
}

/**
 * Builds an `ol/style` `StyleFunction` from a `GeoJsonStyle` so a single style
 * config can sensibly style a mixed-geometry `FeatureCollection`.
 */
export function buildStyleFunction(style: GeoJsonStyle): StyleFunction {
    return feature => {
        const geometryType = feature.getGeometry()?.getType()
        const override = geometryType
            ? style.byGeometryType?.[geometryType as GeoJsonGeometryType]
            : undefined
        const effective: GeoJsonStyle = { ...style, ...override }

        const fill = effective.fill ? new Fill({ color: effective.fill }) : undefined
        const stroke = effective.stroke
            ? new Stroke({
                  color: effective.stroke,
                  width: effective.strokeWidth ?? 1.25,
              })
            : undefined
        const text = effective.label
            ? new Text({ text: String(feature.get(effective.label) ?? '') })
            : undefined

        if (geometryType === 'Point' || geometryType === 'MultiPoint') {
            return new Style({
                image: new Circle({
                    radius: effective.radius ?? 5,
                    fill,
                    stroke,
                }),
                text,
            })
        }

        if (geometryType === 'LineString' || geometryType === 'MultiLineString') {
            return new Style({ stroke, text })
        }

        // Polygon, MultiPolygon, GeometryCollection, etc.
        return new Style({ fill, stroke, text })
    }
}

/**
 * Builds a `VectorLayer` rendering standard GeoJSON geometry types and
 * feature collections, reprojecting from `config.dataProjection` (default
 * `'EPSG:4326'`) into the map's view projection - the same reprojection
 * pattern used by `MapService#handleShapeSelect()` for the shape-selector
 * dropdown.
 */
export async function buildGeoJsonLayer(
    config: GeoJsonLayerConfig,
    options?: { bearerToken?: string; viewProjection?: ProjectionLike }
): Promise<GeoJsonLayerInfo> {
    const parsed = await resolveGeoJsonData(config.data, {
        bearerToken: options?.bearerToken,
    })

    const features = new GeoJSON().readFeatures(parsed, {
        dataProjection: config.dataProjection ?? 'EPSG:4326',
        featureProjection: options?.viewProjection ?? 'EPSG:3857',
    })

    const source = new VectorSource({ features })
    const layer = new VectorLayer({ source })

    if (config.opacity !== undefined) {
        layer.setOpacity(config.opacity)
    }

    if (config.style) {
        layer.setStyle(buildStyleFunction(config.style))
    }

    const extent = source.getExtent()

    return {
        layer,
        extent,
        featureCount: features.length,
    }
}
