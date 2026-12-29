import type { CSSResultGroup } from 'lit'
import { html, nothing } from 'lit'
import { property, query, state } from 'lit/decorators.js'
import { cache } from 'lit/directives/cache.js'
import * as Plotly from 'plotly.js-dist-min'
import { DB_NAME, getDataByKey, IndexedDbStores } from '../../internal/indexeddb.js'
import TerraElement from '../../internal/terra-element.js'
import { watch } from '../../internal/watch.js'
import { AuthMixin } from '../../mixins/auth.mixin.js'
import componentStyles from '../../styles/component.styles.js'
import { downloadCsvFile, serializeCsv } from '../../utilities/csv.js'
import { formatDate } from '../../utilities/date.js'
import { downloadZipFile } from '../../utilities/zip.js'
import type { Variable } from '../browse-variables/browse-variables.types.js'
import TerraButton from '../button/button.component.js'
import TerraDropdown from '../dropdown/dropdown.component.js'
import TerraIcon from '../icon/icon.component.js'
import TerraMap from '../map/map.component.js'
import type TerraPlot from '../plot/plot.component.js'
import type {
    TimeSeriesExportSeries,
    TimeSeriesMetadata,
    VariableDbEntry,
} from '../time-series/time-series.types.js'
import {
    buildTimeSeriesCsvFilename,
    buildTimeSeriesExportFiles,
} from '../time-series/time-series-csv.js'
import { getTimeAveragedMapNotebook } from './notebooks/time-averaged-map-notebook.js'
import { getTimeSeriesNotebook } from './notebooks/time-series-notebook.js'
import { PlotToolbarController } from './plot-toolbar.controller.js'
import styles from './plot-toolbar.styles.js'
import type { DataType, MenuNames } from './plot-toolbar.types.js'

/**
 * @summary Short summary of the component's intended use.
 * @documentation https://terra-ui.netlify.app/components/plot-toolbar
 * @status stable
 * @since 1.0
 *
 * @dependency terra-example
 *
 * @slot - The default slot.
 * @slot example - An example slot.
 *
 * @csspart base - The component's base wrapper.
 *
 * @cssproperty --terra-plot-toolbar-help-menu-display - Controls the display of the help menu button. Set to `none` to hide it. Defaults to `flex`.
 */
export default class TerraPlotToolbar extends AuthMixin(TerraElement) {
    static styles: CSSResultGroup = [componentStyles, styles]
    static dependencies = {
        'terra-icon': TerraIcon,
        'terra-button': TerraButton,
        'terra-map': TerraMap,
        'terra-dropdown': TerraDropdown,
    }

    @property() catalogVariable: Variable
    @property() variableEntryId: string
    @property() plot?: TerraPlot
    @property() timeSeriesData?: Partial<Plotly.Data>[] | Blob
    /**
     * Per-variable time-series export payloads (headers, filtered rows, and
     * reconciliation provenance) used to generate CSV/ZIP downloads.
     */
    @property({ attribute: false })
    timeSeriesExportData?: TimeSeriesExportSeries[]
    @property() location: string
    @property() startDate: string
    @property() endDate: string
    @property() cacheKey: string
    @property() dataType: DataType
    @property({ type: Boolean, attribute: 'show-location' })
    showLocation: boolean = true
    @property({ type: Boolean, attribute: 'show-date-range' })
    showDateRange: boolean
    @property({ type: Array }) colormaps: string[] = []
    @property({ type: String, attribute: 'color-map-name', reflect: true })
    colorMapName: string = 'viridis'
    @property({ type: Number }) opacity = 1
    @property({ type: Boolean, attribute: 'show-citation' })
    showCitation: boolean = false
    @property({ type: Boolean, attribute: 'show-help' }) showHelp: boolean = true
    /**
     * Option hides the Jupyter notebook button in the plot toolbar. Option is set by parent component (time series, time average-map) if Jupyter notebook environemnt is detected.
     */
    @property({ type: Boolean, attribute: 'show-jupyter' }) showJupyter: boolean =
        true

    /**
     * if you include an application citation, it will be displayed in the citation panel alongside the data set citation
     */
    @property({ attribute: 'application-citation' })
    applicationCitation?: string

    @property() mobileView = false

    @property() productLabel?: string

    @property({ type: Number }) bottomSheetDragY = 0

    @state()
    hideTitle: boolean = false

    @state()
    activeMenuItem: MenuNames = null

    @query('#menu') menu: HTMLMenuElement

    @query('.bottom-sheet') private bottomSheet: HTMLDivElement

    #controller = new PlotToolbarController(this)

    metadata: TimeSeriesMetadata
    #isBottomSheetDragging = false
    #bottomSheetStartY = 0

    @watch('activeMenuItem')
    handleFocus(_oldValue: MenuNames, newValue: MenuNames) {
        if (this.mobileView) return
        if (newValue === null) {
            return
        }

        this.menu.focus()
    }
    closeMenu() {
        this.activeMenuItem = null
    }

    #getLocationIcon() {
        if (!this.location) return ''

        return html`<terra-icon
            name="outline-map-pin"
            library="heroicons"
            font-size="1em"
            class="location-icon"
            label="Point location"
        ></terra-icon>`
    }

    #getDateRangeIcon() {
        if (!this.startDate || !this.endDate) return ''

        return html`<terra-icon
            name="outline-calendar-date-range"
            library="heroicons"
            font-size="1em"
            class="date-range-icon"
            label="Date range"
        ></terra-icon>`
    }

    #toggleMobileTitle() {
        if (!this.mobileView || !this.productLabel) return
        this.hideTitle = !this.hideTitle
    }

    firstUpdated() {
        // Title should be hidden by default if mobileView is true and product label has a value
        this.hideTitle = !!(this.mobileView && this.productLabel)
    }

    render() {
        const metadata = [
            this.catalogVariable.dataProductInstrumentShortName,
            this.catalogVariable.dataProductTimeInterval,
        ]
            .filter(Boolean)
            .filter(value => value.toLowerCase() !== 'not applicable')

        return cache(
            !this.catalogVariable
                ? html`<div class="spacer"></div>`
                : html`
                      <header>
                          <div class="title-container">
                              <slot name="title">
                                  <h2 class="title" @click=${this.#toggleMobileTitle}>
                                      ${this.productLabel || ''}
                                      ${this.productLabel ? html`<br />` : ''}
                                      ${
                                          !this.hideTitle
                                              ? this.catalogVariable.dataFieldLongName
                                              : ''
                                      }
                                  </h2>
                              </slot>
                              <slot name="subtitle" ?hidden=${this.hideTitle}>
                                  <h3 class="subtitle">
                                      ${metadata.join(' • ')} •
                                      <a
                                          target="_blank"
                                          href="${
                                              this.catalogVariable
                                                  .dataProductDescriptionUrl
                                          }"
                                          >[${
                                              this.catalogVariable
                                                  .dataProductShortName
                                          }_${
                                              this.catalogVariable.dataProductVersion
                                          }]</a
                                      >
                                      ${
                                          this.showLocation
                                              ? html`• ${this.#getLocationIcon()}
                                            <terra-dropdown
                                                hover
                                                placement="bottom-start"
                                                distance="10">
                                                <span slot="trigger" class="location-text">
                                                    ${(this.location ?? '').replace(
                                                        /,/g,
                                                        ', '
                                                    )}
                                                </span>
                                                <terra-map
                                                    .value=${this.location}
                                                    .fitToValue=${true}
                                                    .staticMode=${true}
                                                    style="width: 300px;"
                                                ></terra-map>
                                            </terra-dropdown>
                                            `
                                              : ''
                                      }
                                      ${
                                          this.showDateRange
                                              ? html`• ${this.#getDateRangeIcon()}
                                                <span
                                                    >${formatDate(this.startDate)} to
                                                    ${formatDate(this.endDate)}</span
                                                >`
                                              : ''
                                      }
                                  </h3>
                              </slot>
                          </div>

                          <div class="toggles" data-mobile-view=${this.mobileView}>
                              <terra-button
                                  circle
                                  outline
                                  aria-expanded=${
                                      this.activeMenuItem === 'information'
                                  }
                                  aria-controls="menu"
                                  aria-haspopup="true"
                                  class="toggle"
                                  @mouseenter=${this.#handleActiveMenuItem}
                                  @click=${this.#handleActiveMenuItem}
                                  data-menu-name="information"
                              >
                                  <span class="sr-only"
                                      >Information for
                                      ${this.catalogVariable.dataFieldLongName}</span
                                  >

                                  <terra-icon
                                        name="outline-information-circle"
                                        library="heroicons"
                                        font-size="1.7em"
                                  ></terra-icon>
                              </terra-button>

                              ${
                                  this.showCitation
                                      ? html`
                                        <terra-button
                                            circle
                                            outline
                                            aria-expanded=${
                                                this.activeMenuItem === 'citation'
                                            }
                                            aria-controls="menu"
                                            aria-haspopup="true"
                                            class="toggle"
                                            @mouseenter=${this.#handleActiveMenuItem}
                                            @click=${this.#handleActiveMenuItem}
                                            data-menu-name="citation"
                                        >
                                            <span class="sr-only"
                                                >Citation for
                                                ${
                                                    this.catalogVariable
                                                        .dataFieldLongName
                                                }</span
                                            >

                                            <span
                                                style="font-weight: 500; font-size: 1.2em"
                                                >C</span
                                            >
                                        </terra-button>
                                    `
                                      : nothing
                              }

                                <terra-button
                                    circle
                                    outline
                                    aria-expanded=${this.activeMenuItem === 'download'}
                                    aria-controls="menu"
                                    aria-haspopup="true"
                                    class="toggle"
                                    @mouseenter=${this.#handleActiveMenuItem}
                                    @click=${this.#handleActiveMenuItem}
                                    data-menu-name="download"
                                >
                                    <span class="sr-only"
                                        >Download options for
                                        ${this.catalogVariable.dataFieldLongName}</span
                                    >

                                    <terra-icon
                                        name="outline-arrow-down-tray"
                                        library="heroicons"
                                        font-size="1.5em"
                                    ></terra-icon>
                                </terra-button>

                                ${
                                    this.showHelp
                                        ? html`
                                    <terra-button
                                        circle
                                        outline
                                        aria-expanded=${this.activeMenuItem === 'help'}
                                        aria-controls="menu"
                                        aria-haspopup="true"
                                        class="toggle help-toggle"
                                        @mouseenter=${this.#handleActiveMenuItem}
                                        @click=${this.#handleActiveMenuItem}
                                        data-menu-name="help"
                                    >
                                        <span class="sr-only"
                                            >Help link for
                                            ${this.catalogVariable.dataFieldLongName}</span
                                        >

                                        <terra-icon
                                            name="outline-question-mark-circle"
                                            library="heroicons"
                                            font-size="1.7em"
                                        ></terra-icon>
                                    </terra-button>
                                    `
                                        : nothing
                                }

                                ${
                                    this.showJupyter
                                        ? html`
                                    <terra-button
                                        circle
                                        outline
                                        aria-expanded=${this.activeMenuItem === 'jupyter'}
                                        aria-controls="menu"
                                        aria-haspopup="true"
                                        class="toggle"
                                        variant="warning"
                                        @mouseenter=${this.#handleActiveMenuItem}
                                        @click=${this.#handleActiveMenuItem}
                                        data-menu-name="jupyter"
                                    >
                                        <span class="sr-only"
                                            >Open in Jupyter Notebook for
                                            ${this.catalogVariable.dataFieldLongName}</span
                                        >

                                        <terra-icon
                                            name="outline-code-bracket"
                                            library="heroicons"
                                            font-size="1.5em"
                                        ></terra-icon>
                                    </terra-button>
                                    `
                                        : nothing
                                }

                                ${
                                    this.dataType === 'geotiff'
                                        ? html`
                                        <terra-button
                                            circle
                                            outline
                                            aria-expanded=${
                                                this.activeMenuItem === 'GeoTIFF'
                                            }
                                            aria-controls="menu"
                                            aria-haspopup="true"
                                            class="toggle"
                                            @mouseenter=${this.#handleActiveMenuItem}
                                            @click=${this.#handleActiveMenuItem}
                                            data-menu-name="GeoTIFF"
                                        >
                                            <terra-icon
                                                name="outline-cog-8-tooth"
                                                library="heroicons"
                                                font-size="1.5em"
                                            ></terra-icon>
                                        </terra-button>
                                    `
                                        : nothing
                                }
                            </div>

                          ${
                              !this.mobileView
                                  ? html`
                                    <menu
                                        role="menu"
                                        id="menu"
                                        data-expanded=${this.activeMenuItem !== null}
                                        tabindex="-1"
                                        @mouseleave=${this.#handleMenuLeave}
                                    >
                                        <li
                                            role="menuitem"
                                            ?hidden=${
                                                this.activeMenuItem !== 'information'
                                            }
                                        >
                                            ${this.#renderInfoPanel()}
                                        </li>

                                        <li
                                            role="menuitem"
                                            ?hidden=${
                                                this.activeMenuItem !== 'citation'
                                            }
                                        >
                                            ${this.#renderCitationPanel()}
                                        </li>

                                        <li
                                            role="menuitem"
                                            ?hidden=${
                                                this.activeMenuItem !== 'download'
                                            }
                                        >
                                            ${this.#renderDownloadPanel()}
                                        </li>

                                        <li
                                            role="menuitem"
                                            ?hidden=${this.activeMenuItem !== 'help'}
                                        >
                                            ${this.#renderHelpPanel()}
                                        </li>

                                        <li
                                            role="menuitem"
                                            ?hidden=${
                                                this.activeMenuItem !== 'jupyter'
                                            }
                                        >
                                            ${this.#renderJupyterNotebookPanel()}
                                        </li>

                                        <li
                                            role="menuitem"
                                            ?hidden=${
                                                this.activeMenuItem !== 'GeoTIFF'
                                            }
                                        >
                                            ${this.#renderGeotiffPanel()}
                                        </li>
                                    </menu>
                                `
                                  : nothing
                          }
                      </header>

                      ${
                          this.mobileView
                              ? html` <div
                                    class="bottom-sheet-backdrop"
                                    data-state=${
                                        this.activeMenuItem ? 'open' : 'close'
                                    }
                                    @click=${this.#handleBottomSheetClose}
                                ></div>
                                <div
                                    data-state=${
                                        this.activeMenuItem ? 'open' : 'close'
                                    }
                                    class="bottom-sheet"
                                    @touchstart=${this.#onBottomSheetTouchStart}
                                    @touchmove=${this.#onBottomSheetTouchMove}
                                    @touchend=${this.#handleBottomSheetEndDrag}
                                    @mousedown=${this.#onBottomSheetMouseDown}
                                >
                                    <div class="bottom-sheet-handle"></div>
                                    <div class="bottom-sheet-content">
                                        ${
                                            this.activeMenuItem === 'information'
                                                ? this.#renderMobileInfoPanel()
                                                : ''
                                        }
                                        ${
                                            this.activeMenuItem === 'citation'
                                                ? this.#renderCitationPanel()
                                                : ''
                                        }
                                        ${
                                            this.activeMenuItem === 'download'
                                                ? this.#renderDownloadPanel()
                                                : ''
                                        }
                                        ${
                                            this.activeMenuItem === 'help'
                                                ? this.#renderHelpPanel()
                                                : ''
                                        }
                                        ${
                                            this.activeMenuItem === 'jupyter'
                                                ? this.#renderJupyterNotebookPanel()
                                                : ''
                                        }
                                        ${
                                            this.activeMenuItem === 'GeoTIFF'
                                                ? this.#renderGeotiffPanel()
                                                : ''
                                        }
                                    </div>
                                </div>`
                              : nothing
                      }
                  `
        )
    }

    #onBottomSheetTouchStart(e: TouchEvent) {
        this.#handleBottomSheetStartDrag(e.touches[0].clientY, e.target)
    }

    #onBottomSheetTouchMove(e: TouchEvent) {
        if (!this.#isBottomSheetDragging) return
        this.#handleBottomSheetMoveDrag(e.touches[0].clientY)
        if (this.bottomSheetDragY > 0) {
            e.cancelable && e.preventDefault()
        }
    }

    #onBottomSheetMouseDown(e: MouseEvent) {
        this.#handleBottomSheetStartDrag(e.clientY, e.target)
        const move = (ev: MouseEvent) => this.#handleBottomSheetMoveDrag(ev.clientY)
        const up = () => {
            this.#handleBottomSheetEndDrag()
            window.removeEventListener('mousemove', move)
            window.removeEventListener('mouseup', up)
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
    }

    #handleBottomSheetStartDrag(y: number, target: EventTarget | null) {
        if (!this.activeMenuItem) return

        const content = this.bottomSheet.querySelector('.bottom-sheet-content')

        // Prevent bottom sheet from being dragged if the user is trying to scroll the content. Only allow dragging if the user is touching the handle or if the content is scrolled to the top
        if (content && content.scrollTop > 0 && target !== this.bottomSheet) return

        this.#isBottomSheetDragging = true
        this.#bottomSheetStartY = y
        this.bottomSheetDragY = 0
        this.bottomSheet.style.transition = 'none'
    }

    #handleBottomSheetMoveDrag(y: number) {
        this.bottomSheetDragY = y - this.#bottomSheetStartY
        if (!this.#isBottomSheetDragging) return
        if (this.bottomSheetDragY > 0) {
            this.bottomSheet.style.transform = `translate(-50%, ${this.bottomSheetDragY}px)`
        }
    }

    #handleBottomSheetEndDrag() {
        const SWIPE_TO_CLOSE_THRESHOLD = 20

        if (!this.#isBottomSheetDragging) return

        this.#isBottomSheetDragging = false
        this.bottomSheet.style.transition =
            'transform 0.35s cubic-bezier(0.25,1,0.5,1)'

        // if the user has dragged the bottom sheet more than the threshold and released, close the bottom sheet. Otherwise, snap it back to the original position
        if (this.bottomSheetDragY > SWIPE_TO_CLOSE_THRESHOLD) {
            this.#handleBottomSheetClose()
        } else {
            this.bottomSheet.style.transform = 'translate(-50%, 0)'
        }
        this.bottomSheetDragY = 0
    }

    #handleBottomSheetClose() {
        this.bottomSheet.style.transform = 'translate(-50%, 100%)'
        setTimeout(() => {
            this.closeMenu()
            this.bottomSheet.style.transform = ''
        }, 150)

        // lockBodyScrolling/unlockBodyScrolling seems like not working well, so we'll manually lock/unlock the body scroll

        // Unlock body scrolling when the menu is closed
        const scrollY = Number(document.body.dataset.scrollLockY || 0)
        document.body.style.position = ''
        document.body.style.top = ''
        document.body.style.left = ''
        document.body.style.right = ''
        document.body.style.width = ''
        delete document.body.dataset.scrollLockY
        window.scrollTo(0, scrollY)
    }

    #handleActiveMenuItem(event: Event) {
        if (this.mobileView && event.type === 'mouseenter') {
            return
        }

        const button = event.currentTarget as HTMLButtonElement
        const menuName = button.dataset.menuName as MenuNames

        // Set the menu item as active.
        this.activeMenuItem = menuName

        // If mobileView is enabled, we want to lock body scrolling when the menu is open to prevent the background from scrolling
        if (this.mobileView) {
            // lockBodyScrolling/unlockBodyScrolling seems like not working well, so we'll manually lock the body scroll
            // lockBodyScrolling(this)
            const scrollY = window.scrollY
            document.body.dataset.scrollLockY = String(scrollY)
            document.body.style.position = 'fixed'
            document.body.style.top = `-${scrollY}px`
            document.body.style.left = '0'
            document.body.style.right = '0'
            document.body.style.width = '100%'
        }
    }

    #handleMenuLeave(event: MouseEvent) {
        if (this.mobileView) return
        // Only close if we're not moving to another element within the component
        // If the GeoTIFF menu is in use, it will only close if you hover outside of the time average map component
        const relatedTarget = event.relatedTarget as HTMLElement

        if (!this.contains(relatedTarget)) {
            this.activeMenuItem = null
        }
    }

    #onShowOpacityChange = (e: Event) => {
        this.opacity = parseFloat((e.target as HTMLInputElement).value)
        this.dispatchEvent(
            new CustomEvent('show-opacity-value', {
                detail: this.opacity,
                bubbles: true,
                composed: true,
            })
        )
    }

    #onColorMapChange = (e: Event) => {
        this.colorMapName = (e.target as HTMLInputElement).value
        this.dispatchEvent(
            new CustomEvent('show-color-map', {
                detail: this.colorMapName,
                bubbles: true,
                composed: true,
            })
        )
    }

    #showCheckBoxToggle = (e: Event) => {
        const checkbox = e.target as HTMLInputElement
        const isChecked = checkbox.checked

        this.dispatchEvent(
            new CustomEvent('show-check-box-toggle', {
                detail: isChecked,
                bubbles: true,
                composed: true,
            })
        )
    }

    #renderGeotiffPanel() {
        return html`
            <h3 class="sr-only">GeoTIFF Settings</h3>

            ${
                this.dataType === 'geotiff'
                    ? html`
                      <p>Select opacity,apply colormaps, and toggle draw profile</p>

                      <label>
                          Layer opacity
                          <input
                              type="range"
                              min="0"
                              max="1"
                              step="0.01"
                              .value=${String(this.opacity)}
                              @input=${this.#onShowOpacityChange}
                          />
                          <span id="opacity-output">${this.opacity.toFixed(2)}</span>
                      </label>

                      <label>
                          ColorMap:
                          <select
                              id="colormap-select"
                              @change=${this.#onColorMapChange}
                          >
                              ${this.colormaps.map(
                                  cm =>
                                      html` <option
                                          value="${cm}"
                                          ?selected=${cm === this.colorMapName}
                                      >
                                          ${cm}
                                      </option>`
                              )}
                          </select>
                      </label>
                      <label>
                          <input
                              type="checkbox"
                              @change=${this.#showCheckBoxToggle}
                          />
                          <slot>Draw Profile</slot>
                      </label>
                  `
                    : nothing
            }
        `
    }

    #renderInfoPanel() {
        return html`
            <h3 class="sr-only">Information</h3>

            <dl>
                <dt>Variable Longname</dt>
                <dd>${this.catalogVariable.dataFieldLongName}</dd>

                <dt>Variable Shortname</dt>
                <dd>
                    ${
                        this.catalogVariable.dataFieldShortName ??
                        this.catalogVariable.dataFieldAccessName
                    }
                </dd>

                <dt>Units</dt>
                <dd>
                    <code>${this.catalogVariable.dataFieldUnits}</code>
                </dd>

                <dt>Data Set Information</dt>
                <dd>
                    <a
                        href=${this.catalogVariable.dataProductDescriptionUrl}
                        rel="noopener noreffer"
                        target="_blank"
                        >${this.catalogVariable.dataProductLongName}

                        <terra-icon
                            name="outline-arrow-top-right-on-square"
                            library="heroicons"
                        ></terra-icon>
                    </a>
                </dd>

                <dt>Variable Information</dt>
                <dd>
                    <a
                        href=${this.catalogVariable.dataFieldDescriptionUrl}
                        rel="noopener noreffer"
                        target="_blank"
                        >Variable Glossary

                        <terra-icon
                            name="outline-arrow-top-right-on-square"
                            library="heroicons"
                        ></terra-icon>
                    </a>
                </dd>
            </dl>
        `
    }

    #renderMobileInfoPanel() {
        const locationArr = this.location.trim().split(',')
        const isLatLon = locationArr.length === 2
        const isBoundingBox = locationArr.length === 4
        const timeAvgMetadata = isBoundingBox
            ? this.#normalizeMetadata(this.metadata)
            : this.metadata

        return html`
            <h3>Request</h3>
            <ul class="bottom-sheet-list">
                ${
                    isLatLon
                        ? html` <li>
                          <strong>Timestamp: </strong>${formatDate(
                              this.metadata.Request_time,
                              'yyyy-MM-dd HH:mm'
                          )}
                      </li>`
                        : ''
                }
                <li>
                    <strong>Begin Datetime: </strong>${formatDate(
                        isBoundingBox
                            ? timeAvgMetadata.userStartDate
                            : this.metadata.begin_time
                    )}
                </li>
                <li>
                    <strong>End Datetime: </strong>${formatDate(
                        isBoundingBox
                            ? timeAvgMetadata.userEndDate
                            : this.metadata.end_time
                    )}
                </li>
                <li>
                    <strong>${isBoundingBox ? 'West' : 'Lat'}: </strong
                    >${locationArr[0]}
                </li>
                <li>
                    <strong>${isBoundingBox ? 'South' : 'Lon'}: </strong
                    >${locationArr[1]}
                </li>
                ${
                    isBoundingBox
                        ? html`
                          <li><strong>East: </strong>${locationArr[2]}</li>
                          <li><strong>North: </strong>${locationArr[3]}</li>
                      `
                        : ''
                }
            </ul>

            <h3>Data Variable</h3>
            <ul class="bottom-sheet-list">
                ${
                    this.productLabel
                        ? html`<li><strong>Label: </strong>${this.productLabel}</li>`
                        : ''
                }
                <li>
                    <strong>Longname: </strong>${
                        this.catalogVariable.dataFieldLongName
                    }
                </li>
                <li>
                    <strong>Shortname: </strong>
                    ${
                        this.catalogVariable.dataFieldShortName ??
                        this.catalogVariable.dataFieldAccessName
                    }
                </li>
                <li>
                    <strong>Units: </strong>
                    ${this.catalogVariable.dataFieldUnits}
                </li>
                <li>
                    <strong>Fill Value: </strong>
                    ${isBoundingBox ? timeAvgMetadata.fillValue : this.metadata.undef}
                </li>

                <li>
                    <strong>Data Product Name: </strong>
                    ${this.catalogVariable.dataProductShortName}.${
                        this.catalogVariable.dataProductVersion
                    }
                </li>
                ${
                    isLatLon
                        ? html`<li><strong>Mean Value: </strong>${this.metadata.mean}</li>
                          <li>
                              <strong>Lat. Resolution: </strong>${
                                  this.metadata.lat_resolution
                              }
                          </li>
                          <li>
                              <strong>Lon. Resolution: </strong>${
                                  this.metadata.lon_resolution
                              }
                          </li>
                          <li><strong>DOI: </strong>${this.metadata.doi}</li>`
                        : ''
                }
                <li>
                    <a
                        href=${this.catalogVariable.dataProductDescriptionUrl}
                        rel="noopener noreffer"
                        target="_blank"
                        >Data Set Information
                        <terra-icon
                            name="outline-arrow-top-right-on-square"
                            library="heroicons"
                        ></terra-icon>
                    </a>
                </li>
            </ul>
        `
    }

    #renderCitationPanel() {
        const citation = this.#controller.collectionCitation?.collectionCitations[0]

        if (!citation) {
            return html`<div class="spacer"></div>`
        }

        return html`
            <h3 class="sr-only">Citation</h3>

            ${
                this.applicationCitation
                    ? html`
                      <p>
                          Please cite both the data used and the application itself.
                      </p>
                  `
                    : nothing
            }

            <p>
                <strong>Data Citation</strong>
            </p>

            <p>
                ${citation?.creator} (${formatDate(citation?.releaseDate, 'yyyy')}),
                ${citation?.title}, Edited by ${citation?.editor},
                ${citation?.releasePlace}, ${citation?.publisher},
                ${this.#controller.collectionCitation?.doi.doi}
            </p>

            ${
                this.applicationCitation
                    ? html`
                      <p>
                          <strong>Application Citation</strong>
                      </p>

                      <p>${this.applicationCitation}</p>
                  `
                    : nothing
            }
        `
    }

    #renderDownloadPanel() {
        return html`
            <h3 class="sr-only">Download Options</h3>

            ${
                this.dataType === 'geotiff'
                    ? html`
                      <p>
                          This plot can be downloaded as a
                          <abbr title="Geotiff">GeoTIFF</abbr>, a
                          <abbr title="Portable Network Graphic">PNG</abbr>, or a
                          <abbr title="Joint Photographic Experts Group">JPG</abbr>
                          image
                      </p>
                  `
                    : html`
                      <p>
                          This plot can be downloaded as a
                          <abbr title="Portable Network Graphic">PNG</abbr> or
                          <abbr title="Joint Photographic Experts Group">JPG</abbr>
                          image, or as
                          <abbr title="Comma-Separated Value">CSV</abbr>
                          data.
                      </p>
                  `
            }
            ${
                this.dataType === 'geotiff'
                    ? html`
                      <terra-button
                          outline
                          variant="default"
                          @click=${this.#downloadGeotiff}
                      >
                          <span class="sr-only">Download Plot Data as </span>
                          GeoTIFF
                          <terra-icon
                              slot="prefix"
                              name="outline-photo"
                              library="heroicons"
                              font-size="1.5em"
                          ></terra-icon>
                      </terra-button>
                      ${this.#renderImageDownloadButtons(true)}
                  `
                    : html`
                      ${this.#renderImageDownloadButtons(false)}
                      <terra-button
                          outline
                          variant="default"
                          @click=${this.#downloadCSV}
                      >
                          <span class="sr-only">Download Plot Data as </span>
                          ${(this.timeSeriesExportData?.length ?? 0) > 1 ? `CSV (ZIP)` : 'CSV'}
                          <terra-icon
                              slot="prefix"
                              name="outline-document-chart-bar"
                              library="heroicons"
                              font-size="1.5em"
                          ></terra-icon>
                      </terra-button>
                  `
            }
        `
    }

    #renderImageDownloadButtons(isMap: boolean) {
        return html`
            <terra-button
                outline
                variant="default"
                @click=${isMap ? this.#downloadMapPNG : this.#downloadPNG}
            >
                <span class="sr-only">Download ${isMap ? 'Map' : 'Plot'} as </span>
                PNG
                <terra-icon
                    slot="prefix"
                    name="outline-photo"
                    library="heroicons"
                    font-size="1.5em"
                ></terra-icon>
            </terra-button>

            <terra-button
                outline
                variant="default"
                @click=${isMap ? this.#downloadMapJPG : this.#downloadJPG}
            >
                <span class="sr-only">Download ${isMap ? 'Map' : 'Plot'} as </span>
                JPG
                <terra-icon
                    slot="prefix"
                    name="outline-photo"
                    library="heroicons"
                    font-size="1.5em"
                ></terra-icon>
            </terra-button>
        `
    }

    #renderHelpPanel() {
        return html`
            <h3 class="sr-only">Help Links</h3>
            <ul>
                <slot name="help-links"></slot>
                <li>
                    <a href="https://forum.earthdata.nasa.gov/viewforum.php?f=7&DAAC=3" rel"noopener noreffer">Earthdata User Forum
                        <terra-icon
                            name="outline-arrow-top-right-on-square"
                            library="heroicons"
                        ></terra-icon>
                    </a>
                </li>
            </ul>
        `
    }

    #renderJupyterNotebookPanel() {
        return html`
            <h3 class="sr-only">Jupyter Notebook Options</h3>
            <p>Open this plot in a Jupyter Notebook to explore the data further.</p>
            <a
                href="#"
                @click=${(e: Event) => {
                    e.preventDefault()
                    this.#handleJupyterNotebookClick()
                }}
            >
                Open in Jupyter Notebook
                <terra-icon
                    name="outline-arrow-top-right-on-square"
                    library="heroicons"
                ></terra-icon>
            </a>
        `
    }

    #handleJupyterNotebookClick() {
        const jupyterLiteUrl = 'https://gesdisc.github.io/jupyterlite/lab/index.html'
        const jupyterWindow = window.open(jupyterLiteUrl, '_blank')

        if (!jupyterWindow) {
            console.error('Failed to open JupyterLite!')
            return
        }

        const handleMessage = (event: any) => {
            if (event.data?.type !== 'jupyterlite-ready') {
                return
            }

            console.log('JupyterLite is ready!')
            this.#sendDataToJupyterNotebook(jupyterWindow)
        }

        window.addEventListener('message', handleMessage.bind(this), {
            once: true,
        })
    }

    #sendDataToJupyterNotebook(jupyterWindow: Window) {
        if (this.dataType === 'geotiff') {
            this.#sendMapDataToJupyterNotebook(jupyterWindow)
        } else {
            this.#sendTimeSeriesDataToJupyterNotebook(jupyterWindow)
        }
    }

    #sendTimeSeriesDataToJupyterNotebook(jupyterWindow: Window) {
        console.log('Sending time series data to JupyterLite...')

        // Fetch the time series data from IndexedDB
        getDataByKey<VariableDbEntry>(
            IndexedDbStores.TIME_SERIES,
            this.cacheKey
        ).then(timeSeriesData => {
            // we don't have an easy way of knowing when JupyterLite finishes loading, so we'll wait a bit and then post our notebook
            setTimeout(() => {
                const notebook = getTimeSeriesNotebook(this)

                jupyterWindow.postMessage(
                    {
                        type: 'load-notebook',
                        filename: `${encodeURIComponent(this.variableEntryId ?? 'plot')}-timeseries.ipynb`,
                        notebook,
                        timeSeriesData,
                        databaseName: DB_NAME,
                        storeName: IndexedDbStores.TIME_SERIES,
                        bearerToken: this.bearerToken,
                    },
                    '*'
                )
            }, 500)
        })
    }

    #sendMapDataToJupyterNotebook(jupyterWindow: Window) {
        console.log('Sending map data to JupyterLite...')

        // Fetch the time series data from IndexedDB
        getDataByKey<Blob>(IndexedDbStores.TIME_AVERAGE_MAP, this.cacheKey).then(
            blob => {
                // we don't have an easy way of knowing when JupyterLite finishes loading, so we'll wait a bit and then post our notebook
                setTimeout(() => {
                    const notebook = getTimeAveragedMapNotebook(this)

                    jupyterWindow.postMessage(
                        {
                            type: 'load-notebook',
                            filename: `${encodeURIComponent(this.variableEntryId ?? 'plot')}-map.ipynb`,
                            notebook,
                            blob,
                            databaseName: DB_NAME,
                            storeName: IndexedDbStores.TIME_AVERAGE_MAP,
                            token: this.bearerToken,
                        },
                        '*'
                    )
                }, 500)
            }
        )
    }

    #downloadPNG(_event: Event) {
        Plotly.downloadImage(this.plot!.base, {
            filename: this.catalogVariable!.dataFieldId,
            format: 'png',
            width: 1920,
            height: 1080,
        })
    }

    #downloadJPG(_event: Event) {
        Plotly.downloadImage(this.plot!.base, {
            filename: this.catalogVariable!.dataFieldId,
            format: 'jpeg',
            width: 1920,
            height: 1080,
        })
    }

    /**
     * Exports plotted time-series data as a direct `.csv` when only one file is
     * produced, or bundles multiple files (multi-variable CSVs and/or `CSV_Notes.txt`)
     * into a `.zip` archive. Falls back to serializing raw `timeSeriesData` traces
     * when standalone consumers do not supply `timeSeriesExportData`.
     */
    async #downloadCSV(_event: Event) {
        if (this.timeSeriesExportData !== undefined) {
            const { files, zipFilename } = buildTimeSeriesExportFiles({
                series: this.timeSeriesExportData,
                location: this.location,
                startDate: this.startDate,
                endDate: this.endDate,
            })

            switch (files.length) {
                case 0:
                    break
                case 1:
                    downloadCsvFile(files[0].content as string, files[0].filename)
                    break
                default:
                    await downloadZipFile(files, zipFilename)
            }

            return
        }

        if (!Array.isArray(this.timeSeriesData)) {
            return
        }

        const rows: unknown[][] = []
        for (const trace of this.timeSeriesData) {
            const xValues = 'x' in trace ? trace.x : undefined
            const yValues = 'y' in trace ? trace.y : undefined
            if (!Array.isArray(xValues) || !Array.isArray(yValues)) {
                continue
            }

            for (let i = 0; i < xValues.length; i++) {
                rows.push([xValues[i], yValues[i]])
            }
        }

        if (rows.length === 0) {
            return
        }

        const csv = `${serializeCsv(['x', 'y'], rows)}\n`
        const filename = buildTimeSeriesCsvFilename({
            variableId: this.catalogVariable?.dataFieldId,
            location: this.location,
            startDate: this.startDate,
            endDate: this.endDate,
        })
        downloadCsvFile(csv, filename)
    }

    #downloadGeotiff() {
        if (!this.timeSeriesData || !(this.timeSeriesData instanceof Blob)) {
            console.warn('No GeoTIFF available to download.')
            return
        }

        const url = URL.createObjectURL(this.timeSeriesData)
        const a = document.createElement('a')

        const locationStr = `${this.location!.replace(/,/g, '_')}`
        const file_name = `${this.variableEntryId}_${this.startDate}-${this.endDate}_${locationStr}.tif`
        a.href = url
        a.download = `${file_name}`
        a.style.display = 'none'
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        console.log('Successfully downloaded tiff file...')
    }

    #downloadMapPNG() {
        this.emit('terra-plot-toolbar-export-image', {
            detail: { format: 'png' },
        })
    }

    #downloadMapJPG() {
        this.emit('terra-plot-toolbar-export-image', {
            detail: { format: 'jpg' },
        })
    }

    /**
     * Converts raw object with human-readable keys
     * (e.g. "User Start Date:", "Fill Value:")
     * into a cleaner camelCase object usable in code
     * (e.g. metadata.userStartDate, metadata.fillValue).
     *
     * @param raw - Original object with human-readable keys
     * @returns Normalized object with camelCase keys
     */
    #normalizeMetadata<T>(raw: Record<string, T>) {
        const result: Record<string, T> = {}

        Object.entries(raw).forEach(([key, value]) => {
            const cleanKey = key
                .replace(/:$/, '')
                .toLowerCase()
                .replace(/[^a-z0-9]+(.)/g, (_, c) => c.toUpperCase())
            result[cleanKey] = value
        })

        return result
    }
}
