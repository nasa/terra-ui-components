import type { QueryClient } from '@tanstack/query-core'
import type TileLayer from 'ol/layer/Tile.js'
import type VectorTileLayer from 'ol/layer/VectorTile.js'
import {
    buildGeoJsonLayer,
    type GeoJsonLayerConfig,
    type GeoJsonLayerInfo,
    layerRequiresAuthentication as geoJsonLayerRequiresAuthentication,
} from './geojson.layer.js'
import {
    buildGeoTiffLayer,
    type GeoTiffLayerConfig,
    type GeoTiffLayerInfo,
    layerRequiresAuthentication as geoTiffLayerRequiresAuthentication,
} from './geotiff.layer.js'
import {
    buildGibsLayer,
    type GibsLayerConfig,
    type GibsLayerInfo,
} from './gibs.layer.js'

/**
 * Declarative config for any layer `<terra-map layers>` can build, discriminated
 * by `type`: `'gibs'` (raster) / `'gibs-vector'` from GIBS, `'geotiff'` for a
 * standalone GeoTIFF/COG by URL, or `'geojson'` for a GeoJSON object or file.
 */
export type MapLayerConfig = GibsLayerConfig | GeoTiffLayerConfig | GeoJsonLayerConfig

export type MapLayerResult =
    | {
          type: 'gibs' | 'gibs-vector'
          layer: TileLayer | VectorTileLayer
          legend: GibsLayerInfo['legend']
      }
    | { type: 'geotiff'; layer: GeoTiffLayerInfo['layer']; info: GeoTiffLayerInfo }
    | { type: 'geojson'; layer: GeoJsonLayerInfo['layer']; info: GeoJsonLayerInfo }

export type BuildMapLayerOptions = {
    bearerToken?: string
    queryClient?: QueryClient
    viewProjection?: import('ol/proj.js').ProjectionLike
}

/**
 * Builds a layer from a `MapLayerConfig`, dispatching to `buildGibsLayer()`,
 * `buildGeoTiffLayer()`, or `buildGeoJsonLayer()` based on `config.type`.
 */
export async function buildMapLayer(
    config: MapLayerConfig,
    options?: BuildMapLayerOptions
): Promise<MapLayerResult> {
    if (config.type === 'geotiff') {
        const info = await buildGeoTiffLayer(config, options)
        return { type: 'geotiff', layer: info.layer, info }
    }

    if (config.type === 'geojson') {
        const info = await buildGeoJsonLayer(config, options)
        return { type: 'geojson', layer: info.layer, info }
    }

    const { layer, legend } = await buildGibsLayer(config, options)
    return { type: config.type, layer, legend }
}

export function layerRequiresAuthentication(config: MapLayerConfig): boolean {
    if (config.type === 'geotiff') {
        return geoTiffLayerRequiresAuthentication(config)
    }

    if (config.type === 'geojson') {
        return geoJsonLayerRequiresAuthentication(config)
    }

    return false
}
