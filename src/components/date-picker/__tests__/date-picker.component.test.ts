import { expect, fixture, html } from '@open-wc/testing'
import { elementUpdated, oneEvent } from '@open-wc/testing-helpers'
import { Temporal } from 'temporal-polyfill'
import '../date-picker.js'
import type TerraDatePicker from '../date-picker.js'

// Helper to get a date string in YYYY-MM-DD format
function formatDate(date: any): string {
    if (!date) return ''
    if (typeof date.toString === 'function' && !date.toISOString) {
        return date.toString()
    }
    return date.toISOString().split('T')[0]
}

// Helper to get month/year from a Date
function getMonthYear(date: any): string {
    if (!date) return ''
    const year = date.year ?? date.getFullYear?.()
    const month = date.month ?? date.getMonth?.() + 1
    return `${year}-${String(month).padStart(2, '0')}`
}

function getCalendar(
    el: TerraDatePicker,
    isLeft: boolean = true
): HTMLElement | undefined {
    const calendars = el.shadowRoot?.querySelectorAll<HTMLElement>('.calendar')
    return isLeft ? calendars?.[0] : calendars?.[1]
}

// Helper to find calendar day buttons in shadow root
function getCalendarDays(el: any, isLeft: boolean = true): NodeListOf<HTMLElement> {
    const calendars = el.shadowRoot?.querySelectorAll('.calendar')
    const calendar = isLeft ? calendars?.[0] : calendars?.[1]
    return calendar?.querySelectorAll('.calendar__day') || ([] as any)
}

// Helper to find a specific date button
function findDateButton(
    el: any,
    targetDate: Date,
    isLeft: boolean = true
): HTMLElement | null {
    const days = getCalendarDays(el, isLeft)
    for (const day of Array.from(days)) {
        const dateStr = day.textContent?.trim()
        if (dateStr && parseInt(dateStr, 10) === targetDate.getDate()) {
            // Check if it's in the current month (not grayed out)
            if (!day.classList.contains('calendar__day--outside')) {
                return day
            }
        }
    }
    return null
}

// Helper function to make selecting a specific date on the calendar easier
async function selectDate(el: TerraDatePicker, date: Date, isLeft: boolean = true) {
    const calendar = getCalendar(el, isLeft)

    if (!calendar) {
        throw new Error('Calendar not found')
    }

    const monthDropdown = calendar.querySelector<HTMLButtonElement>(
        '.calendar__month-button'
    )

    if (!monthDropdown) {
        throw new Error('Month dropdown not found')
    }

    monthDropdown.click()
    await elementUpdated(el)

    // find the month option that contains the text of the month of the date
    const monthOption = [
        ...(calendar.querySelectorAll<HTMLButtonElement>('.calendar__month-option') ||
            []),
    ].filter((option: HTMLElement) =>
        option.textContent?.includes(
            date.toLocaleString('default', { month: 'long' })
        )
    )

    if (!monthOption) {
        throw new Error('Month option not found')
    }

    monthOption[0]?.click()
    await elementUpdated(el)

    // select the year
    const yearInput = calendar.querySelector<HTMLInputElement>(
        '.calendar__year-input'
    )

    if (!yearInput) {
        throw new Error('Year input not found')
    }

    yearInput.value = date.getFullYear().toString()
    yearInput.dispatchEvent(new Event('input'))
    await elementUpdated(el)

    // Verify the calendar is showing the correct month/year
    const displayedMonth: any = isLeft ? el.leftMonth : el.rightMonth
    const dispYear = displayedMonth.year ?? displayedMonth.getFullYear?.()
    const dispMonth = (displayedMonth.month ?? displayedMonth.getMonth?.() + 1) - 1
    if (dispYear !== date.getFullYear() || dispMonth !== date.getMonth()) {
        throw new Error(
            `Calendar not showing correct month. Expected ${date.getFullYear()}-${date.getMonth() + 1}, got ${dispYear}-${dispMonth + 1}`
        )
    }

    // select the day
    const dayButton = findDateButton(el, date, isLeft)
    if (!dayButton) {
        throw new Error('Day button not found')
    }
    dayButton.click()
    await elementUpdated(el)
}

/**
 * Mock Date methods to simulate a specific timezone for deterministic testing.
 * This mocks getHours(), getMinutes(), and getTimezoneOffset() to return values
 * as if the system is in Pacific Daylight Time (PDT, UTC-7).
 *
 * Note: getTimezoneOffset() returns the offset in minutes from UTC.
 * For timezones behind UTC (like PDT), it returns a POSITIVE number.
 * PDT (UTC-7) = 420 minutes = 7 hours behind UTC.
 *
 * @param offsetMinutes - Timezone offset in minutes (e.g., 420 for PDT = UTC-7)
 * @returns A function to restore the original Date methods
 */
function mockTimezoneOffset(offsetMinutes: number): () => void {
    const originalGetHours = Date.prototype.getHours
    const originalGetMinutes = Date.prototype.getMinutes
    const originalGetTimezoneOffset = Date.prototype.getTimezoneOffset

    // Mock getTimezoneOffset to return the desired offset
    // Note: getTimezoneOffset() returns positive for timezones behind UTC
    Date.prototype.getTimezoneOffset = () => offsetMinutes

    // Mock getHours and getMinutes to account for the timezone offset
    // getTimezoneOffset() returns the offset from local to UTC, so:
    // local time = UTC time - offset
    // For PDT (UTC-7): offset = 420 minutes, so subtract 7 hours
    Date.prototype.getHours = function () {
        const utcHours = this.getUTCHours()
        const offsetHours = Math.floor(offsetMinutes / 60)
        // Subtract offset to convert UTC to local time
        let localHours = utcHours - offsetHours
        if (localHours < 0) localHours += 24
        if (localHours >= 24) localHours -= 24
        return localHours
    }

    Date.prototype.getMinutes = function () {
        const utcMinutes = this.getUTCMinutes()
        const offsetMinutesRemainder = offsetMinutes % 60
        // Subtract offset to convert UTC to local time
        let localMinutes = utcMinutes - offsetMinutesRemainder
        if (localMinutes < 0) {
            localMinutes += 60
            // Note: This doesn't adjust hours, but for our test case (30 minutes),
            // the offset remainder is 0, so this won't be an issue
        }
        if (localMinutes >= 60) {
            localMinutes -= 60
        }
        return localMinutes
    }

    return () => {
        Date.prototype.getHours = originalGetHours
        Date.prototype.getMinutes = originalGetMinutes
        Date.prototype.getTimezoneOffset = originalGetTimezoneOffset
    }
}

describe('<terra-date-picker>', () => {
    describe('Basic Rendering', () => {
        it('should render a component', async () => {
            const el = await fixture(html` <terra-date-picker></terra-date-picker> `)
            expect(el).to.exist
        })

        it('should render with default label', async () => {
            const el: any = await fixture(html`
                <terra-date-picker></terra-date-picker>
            `)
            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.label).to.equal('Select Date')
        })

        it('should render with custom label', async () => {
            const el: any = await fixture(html`
                <terra-date-picker label="Event Date"></terra-date-picker>
            `)
            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.label).to.equal('Event Date')
        })

        it('should render with help text', async () => {
            const el: any = await fixture(html`
                <terra-date-picker help-text="Format: YYYY-MM-DD"></terra-date-picker>
            `)
            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.helpText).to.equal('Format: YYYY-MM-DD')
        })
    })

    describe('Properties', () => {
        it('should accept id property', async () => {
            const el: any = await fixture(html`
                <terra-date-picker id="test-picker"></terra-date-picker>
            `)
            expect(el.id).to.equal('test-picker')
        })

        it('should accept range property', async () => {
            const el: any = await fixture(html`
                <terra-date-picker range></terra-date-picker>
            `)
            expect(el.range).to.be.true
        })

        it('should accept min-date and max-date', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    min-date="2024-01-01"
                    max-date="2024-12-31"
                ></terra-date-picker>
            `)
            expect(el.minDate).to.equal('2024-01-01')
            expect(el.maxDate).to.equal('2024-12-31')
        })

        it('should accept start-date and end-date', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    start-date="2024-03-20"
                    end-date="2024-03-25"
                ></terra-date-picker>
            `)
            expect(el.startDate).to.equal('2024-03-20')
            expect(el.endDate).to.equal('2024-03-25')
        })

        it('should accept inline property', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline></terra-date-picker>
            `)
            expect(el.inline).to.be.true
            expect(el.isOpen).to.be.true
        })

        it('should accept split-inputs property', async () => {
            const el: any = await fixture(html`
                <terra-date-picker range split-inputs></terra-date-picker>
            `)
            expect(el.splitInputs).to.be.true
        })

        it('should accept enable-time property', async () => {
            const el: any = await fixture(html`
                <terra-date-picker enable-time></terra-date-picker>
            `)
            expect(el.enableTime).to.be.true
        })

        it('should accept show-presets property', async () => {
            const el: any = await fixture(html`
                <terra-date-picker show-presets></terra-date-picker>
            `)
            expect(el.showPresets).to.be.true
        })
    })

    describe('Clear Functionality', () => {
        it('should clear single date selection', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline start-date="2024-03-20"></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(el.selectedStart).to.not.be.null

            el.clear()
            await elementUpdated(el)

            expect(el.selectedStart).to.be.null
            expect(el.selectedEnd).to.be.null
        })

        it('should clear date range selection', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    range
                    inline
                    start-date="2024-03-20"
                    end-date="2024-03-25"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(el.selectedStart).to.not.be.null
            expect(el.selectedEnd).to.not.be.null

            el.clear()
            await elementUpdated(el)

            expect(el.selectedStart).to.be.null
            expect(el.selectedEnd).to.be.null
        })

        it('should emit change event with empty dates when cleared', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline start-date="2024-03-20"></terra-date-picker>
            `)
            await elementUpdated(el)

            const eventPromise = oneEvent(el, 'terra-date-range-change')

            el.clear()

            const event = await eventPromise

            expect(event.detail.startDate).to.equal('')
            expect(event.detail.endDate).to.equal('')
        })

        it('should reset time values to defaults when cleared', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    inline
                    enable-time
                    start-date="2024-03-20T10:30:45"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(el.startHour).to.equal(10)
            expect(el.startMinute).to.equal(30)
            expect(el.startSecond).to.equal(45)

            el.clear()
            await elementUpdated(el)

            expect(el.startHour).to.equal(0)
            expect(el.startMinute).to.equal(0)
            expect(el.startSecond).to.equal(0)
            expect(el.endHour).to.equal(23)
            expect(el.endMinute).to.equal(59)
            expect(el.endSecond).to.equal(59)
        })
    })

    describe('Single Date Selection', () => {
        it('should initialize with start-date', async () => {
            const el: any = await fixture(html`
                <terra-date-picker start-date="2024-03-20"></terra-date-picker>
            `)
            await elementUpdated(el)
            expect(el.selectedStart).to.not.be.null
            expect(formatDate(el.selectedStart)).to.equal('2024-03-20')
        })

        it('should emit terra-date-range-change when date is selected', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline></terra-date-picker>
            `)
            await elementUpdated(el)

            const eventPromise = oneEvent(el, 'terra-date-range-change')

            await selectDate(el, new Date(2024, 2, 16)) // March 16, 2024

            const event = await eventPromise

            expect(event.detail.startDate).to.equal('2024-03-16')
            expect(event.detail.endDate).to.equal('')
        })

        it('should update display value when date is selected', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline></terra-date-picker>
            `)
            await elementUpdated(el)

            await selectDate(el, new Date(2023, 1, 5)) // February 5, 2023

            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.include('2023-02-05')
        })
    })

    describe('Range Selection', () => {
        it('should initialize with start-date and end-date in range mode', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    range
                    start-date="2024-03-20"
                    end-date="2024-03-25"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            expect(el.selectedStart).to.not.be.null
            expect(el.selectedEnd).to.not.be.null
            expect(formatDate(el.selectedStart)).to.equal('2024-03-20')
            expect(formatDate(el.selectedEnd)).to.equal('2024-03-25')
        })

        it('should emit terra-date-range-change when range is selected', async () => {
            const el: any = await fixture(html`
                <terra-date-picker range inline></terra-date-picker>
            `)
            await elementUpdated(el)

            const eventPromise = oneEvent(el, 'terra-date-range-change')

            // Select start date
            const startDate = new Date(2024, 2, 15) // March 15
            await selectDate(el, startDate, true)

            // Select end date
            const endDate = new Date(2024, 2, 20) // March 20
            await selectDate(el, endDate, true)

            const event = await eventPromise

            expect(event.detail.startDate).to.equal('2024-03-15')
            expect(event.detail.endDate).to.equal('2024-03-20')
        })

        it('should swap dates if end date is before start date', async () => {
            const el: any = await fixture(html`
                <terra-date-picker range inline></terra-date-picker>
            `)
            await elementUpdated(el)

            const eventPromise = oneEvent(el, 'terra-date-range-change')

            // Select later date first
            const laterDate = new Date(2024, 2, 20) // March 20
            await selectDate(el, laterDate, true)

            // Select earlier date
            const earlierDate = new Date(2024, 2, 15) // March 15
            await selectDate(el, earlierDate, true)

            const event = await eventPromise

            expect(event.detail.startDate).to.equal('2024-03-15')
            expect(event.detail.endDate).to.equal('2024-03-20')
        })

        it('should display range in input value', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    range
                    start-date="2024-03-20"
                    end-date="2024-03-25"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.include('2024-03-20')
            expect(input?.value).to.include('2024-03-25')
        })

        it('should emit correct dates without timezone conversion when dates are set programmatically', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    range
                    inline
                    start-date="2026-02-06"
                    end-date="2026-02-07"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            // Verify dates are emitted correctly (not shifted due to timezone conversion)
            const eventPromise = oneEvent(el, 'terra-date-range-change')

            // Trigger a change by clicking the same dates (should emit the same dates)
            const feb6 = new Date(2026, 1, 6) // February 6
            const feb7 = new Date(2026, 1, 7) // February 7

            await selectDate(el, feb6, true)
            await selectDate(el, feb7, true)

            const event = await eventPromise

            // These should be the actual dates selected, not shifted by timezone
            expect(event.detail.startDate).to.equal('2026-02-06')
            expect(event.detail.endDate).to.equal('2026-02-07')
        })

        it('should display correct dates in split inputs without timezone shift', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    range
                    split-inputs
                    start-date="2026-02-06"
                    end-date="2026-02-07"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const inputs = el.shadowRoot?.querySelectorAll('terra-input')
            const startInput = inputs?.[0]
            const endInput = inputs?.[1]

            expect(startInput?.value).to.include('2026-02-06')
            expect(endInput?.value).to.include('2026-02-07')
        })
    })

    describe('Month Synchronization (Current Behavior)', () => {
        it('should set leftMonth to start date month when start-date changes', async () => {
            const el: any = await fixture(html`
                <terra-date-picker start-date="2024-03-20"></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(getMonthYear(el.leftMonth)).to.equal('2024-03')
        })

        it('should set rightMonth to end date month when end-date changes in range mode', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    range
                    start-date="2024-03-20"
                    end-date="2024-12-15"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(getMonthYear(el.leftMonth)).to.equal('2024-03')
            expect(getMonthYear(el.rightMonth)).to.equal('2024-12')
        })

        it('should set rightMonth to leftMonth + 1 when no end-date in range mode', async () => {
            const el: any = await fixture(html`
                <terra-date-picker range start-date="2024-03-20"></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(getMonthYear(el.leftMonth)).to.equal('2024-03')
            expect(getMonthYear(el.rightMonth)).to.equal('2024-04')
        })

        it('should preserve right calendar when single-month range is selected on left calendar', async () => {
            // Case 1: Left calendar shows September, right shows December
            // User selects September 2-4 on the left calendar
            // Right calendar should stay at December
            const el: any = await fixture(html`
                <terra-date-picker range inline></terra-date-picker>
            `)
            await elementUpdated(el)

            // Manually set calendars to different months (simulating user navigation)
            el.leftMonth = new Date(2024, 8, 1) // September
            el.rightMonth = new Date(2024, 11, 1) // December
            await elementUpdated(el)

            // Now set a range that's entirely in September
            el.startDate = '2024-09-02'
            el.endDate = '2024-09-04'
            await elementUpdated(el)

            // Left calendar should show September, right should stay at December
            expect(getMonthYear(el.leftMonth)).to.equal('2024-09')
            expect(getMonthYear(el.rightMonth)).to.equal('2024-12')
        })

        it('should preserve left calendar when single-month range is selected on right calendar', async () => {
            // Case 2: Left calendar shows September, right shows December
            // User selects December 1-2 on the right calendar
            // Left calendar should stay at September
            const el: any = await fixture(html`
                <terra-date-picker range inline></terra-date-picker>
            `)
            await elementUpdated(el)

            // Manually set calendars to different months
            el.leftMonth = new Date(2024, 8, 1) // September
            el.rightMonth = new Date(2024, 11, 1) // December
            await elementUpdated(el)

            // Now set a range that's entirely in December
            el.startDate = '2024-12-01'
            el.endDate = '2024-12-02'
            await elementUpdated(el)

            // Left calendar should stay at September, right should show December
            expect(getMonthYear(el.leftMonth)).to.equal('2024-09')
            expect(getMonthYear(el.rightMonth)).to.equal('2024-12')
        })

        it('should update only left calendar when single-month range is in neither visible month', async () => {
            // Case 3: Left calendar shows September, right shows December
            // User selects a range in a different month (e.g., March)
            // Only the left calendar should change to show March
            const el: any = await fixture(html`
                <terra-date-picker range inline></terra-date-picker>
            `)
            await elementUpdated(el)

            // Manually set calendars to different months
            el.leftMonth = new Date(2024, 8, 1) // September
            el.rightMonth = new Date(2024, 11, 1) // December
            await elementUpdated(el)

            // Now set a range that's entirely in March (neither visible month)
            el.startDate = '2024-03-10'
            el.endDate = '2024-03-15'
            await elementUpdated(el)

            // Left calendar should show March, right should stay at December
            expect(getMonthYear(el.leftMonth)).to.equal('2024-03')
            expect(getMonthYear(el.rightMonth)).to.equal('2024-12')
        })

        it('should set right calendar to next month on initial load with single-month range', async () => {
            // When a single-month range is provided on initial load,
            // left should show the selection month, right should show next month
            const el: any = await fixture(html`
                <terra-date-picker
                    range
                    start-date="2024-03-20"
                    end-date="2024-03-25"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            // Left should show March, right should show April (next month)
            expect(getMonthYear(el.leftMonth)).to.equal('2024-03')
            expect(getMonthYear(el.rightMonth)).to.equal('2024-04')
        })

        it('should update both calendars when range spans different months', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    range
                    start-date="2024-03-20"
                    end-date="2024-06-15"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(getMonthYear(el.leftMonth)).to.equal('2024-03')
            expect(getMonthYear(el.rightMonth)).to.equal('2024-06')
        })

        it('should update months when start-date changes externally', async () => {
            const el: any = await fixture(html`
                <terra-date-picker start-date="2024-03-20"></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(getMonthYear(el.leftMonth)).to.equal('2024-03')

            // Change start-date externally
            el.startDate = '2024-07-15'
            await elementUpdated(el)

            expect(getMonthYear(el.leftMonth)).to.equal('2024-07')
        })

        it('should update months when end-date changes externally in range mode', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    range
                    start-date="2024-03-20"
                    end-date="2024-03-25"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            // Change end-date externally
            el.endDate = '2024-08-10'
            await elementUpdated(el)

            expect(getMonthYear(el.leftMonth)).to.equal('2024-03')
            expect(getMonthYear(el.rightMonth)).to.equal('2024-08')
        })
    })

    describe('Calendar Navigation', () => {
        it('should navigate to previous month on left calendar', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline></terra-date-picker>
            `)
            await elementUpdated(el)

            const initialMonth = el.leftMonth.getMonth?.() ?? el.leftMonth.month - 1
            const prevButton = el.shadowRoot?.querySelectorAll(
                '.calendar__nav'
            )?.[0] as HTMLElement
            prevButton?.click()
            await elementUpdated(el)

            const newMonth = el.leftMonth.getMonth?.() ?? el.leftMonth.month - 1
            expect(newMonth).to.equal(initialMonth === 0 ? 11 : initialMonth - 1)
        })

        it('should navigate to next month on left calendar', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline></terra-date-picker>
            `)
            await elementUpdated(el)

            const initialMonth = el.leftMonth.getMonth?.() ?? el.leftMonth.month - 1
            const nextButton = el.shadowRoot?.querySelectorAll(
                '.calendar__nav'
            )?.[1] as HTMLElement
            nextButton?.click()
            await elementUpdated(el)

            const newMonth = el.leftMonth.getMonth?.() ?? el.leftMonth.month - 1
            expect(newMonth).to.equal(initialMonth === 11 ? 0 : initialMonth + 1)
        })

        it('should navigate to previous month on right calendar in range mode', async () => {
            const el: any = await fixture(html`
                <terra-date-picker range inline></terra-date-picker>
            `)
            await elementUpdated(el)

            const initialMonth = el.rightMonth.getMonth?.() ?? el.rightMonth.month - 1
            const calendars = el.shadowRoot?.querySelectorAll('.calendar')
            const rightCalendar = calendars?.[1]
            const prevButton = rightCalendar?.querySelectorAll(
                '.calendar__nav'
            )?.[0] as HTMLElement
            prevButton?.click()
            await elementUpdated(el)

            const newMonth = el.rightMonth.getMonth?.() ?? el.rightMonth.month - 1
            expect(newMonth).to.equal(initialMonth === 0 ? 11 : initialMonth - 1)
        })

        it('should change year when year input changes', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline></terra-date-picker>
            `)
            await elementUpdated(el)

            const yearInput = el.shadowRoot?.querySelector(
                '.calendar__year-input'
            ) as HTMLInputElement
            yearInput.value = '2025'
            yearInput.dispatchEvent(new Event('input'))
            await elementUpdated(el)

            const year = el.leftMonth.getFullYear?.() ?? el.leftMonth.year
            expect(year).to.equal(2025)
        })
    })

    describe('Min/Max Date Constraints', () => {
        it('should disable dates before min-date', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    inline
                    min-date="2024-03-15"
                    start-date="2024-04-05"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            await selectDate(el, new Date(2024, 2, 10)) // try to select a date before min-date

            expect(el.startDate).to.equal('2024-04-05') // should not change
        })

        it('should disable dates before min-date when start date is not set', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline min-date="2024-03-15"></terra-date-picker>
            `)
            await elementUpdated(el)

            await selectDate(el, new Date(2024, 2, 10)) // try to select a date before min-date

            expect(el.startDate).to.equal(undefined) // should not change
        })

        it('should disable dates after max-date', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline max-date="2024-03-20"></terra-date-picker>
            `)
            await elementUpdated(el)

            // Navigate to a month with dates after max-date
            el.leftMonth = new Date(2024, 2, 1) // March
            await elementUpdated(el)

            // Find a date after max-date
            const afterMax = new Date(2024, 2, 25) // March 25
            const dateButton = findDateButton(el, afterMax, true)
            if (dateButton) {
                expect(dateButton.classList.contains('calendar__day--disabled')).to.be
                    .true
            }
        })

        it('should not allow selection of disabled dates', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline min-date="2024-03-15"></terra-date-picker>
            `)
            await elementUpdated(el)

            const beforeMinDate = new Date(2024, 2, 10)

            await selectDate(el, beforeMinDate)

            const dateButton = findDateButton(el, beforeMinDate, true)
            if (dateButton) {
                const button = dateButton as HTMLButtonElement
                if (!button.disabled) {
                    const initialSelected = el.selectedStart
                    dateButton.click()
                    await elementUpdated(el)

                    // Selection should not change
                    expect(el.selectedStart).to.deep.equal(initialSelected)
                }
            }
        })
    })

    describe('Presets', () => {
        it('should gate "All time" behind both min-date and max-date', async () => {
            const el: any = await fixture(html`
                <terra-date-picker show-presets inline range></terra-date-picker>
            `)
            await elementUpdated(el)

            const getPresetLabels = () =>
                Array.from(
                    el.shadowRoot?.querySelectorAll('.date-picker__preset') || []
                ).map((btn: any) => btn.textContent?.trim())

            // Unbounded: relative presets exist, "All time" is absent
            expect(getPresetLabels()).to.include('Today')
            expect(getPresetLabels()).to.not.include('All time')

            // Partial bound (only min-date): "All time" is still absent
            el.minDate = '2020-01-01'
            await elementUpdated(el)
            expect(getPresetLabels()).to.not.include('All time')

            // Partial bound (only max-date): "All time" is still absent
            el.minDate = undefined
            el.maxDate = '2030-12-31'
            await elementUpdated(el)
            expect(getPresetLabels()).to.not.include('All time')

            // Fully bounded (both min and max): "All time" is present
            el.minDate = '2020-01-01'
            await elementUpdated(el)
            expect(getPresetLabels()).to.include('All time')
        })

        it('should select relative dates and emit event when clicked', async () => {
            const el: any = await fixture(html`
                <terra-date-picker show-presets inline range></terra-date-picker>
            `)
            await elementUpdated(el)

            const todayPreset = Array.from(
                el.shadowRoot?.querySelectorAll('.date-picker__preset') || []
            ).find((btn: any) => btn.textContent?.trim() === 'Today') as HTMLElement

            expect(todayPreset, 'Today preset button should exist').to.exist

            const eventPromise = oneEvent(el, 'terra-date-range-change')
            todayPreset.click()
            const event = await eventPromise

            const now = new Date()
            const year = now.getFullYear()
            const month = String(now.getMonth() + 1).padStart(2, '0')
            const day = String(now.getDate()).padStart(2, '0')
            const expectedDate = `${year}-${month}-${day}`

            expect(event.detail.startDate).to.equal(expectedDate)
            expect(event.detail.endDate).to.equal(expectedDate)
            expect(el.selectedStart).to.not.be.null
            expect(el.selectedEnd).to.not.be.null
        })

        it('should select full bounded range when "All time" is clicked', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    show-presets
                    inline
                    range
                    min-date="2020-01-01"
                    max-date="2030-12-31"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const allTimePreset = Array.from(
                el.shadowRoot?.querySelectorAll('.date-picker__preset') || []
            ).find(
                (btn: any) => btn.textContent?.trim() === 'All time'
            ) as HTMLElement

            expect(allTimePreset, 'All time preset button should exist').to.exist

            const eventPromise = oneEvent(el, 'terra-date-range-change')
            allTimePreset.click()
            const event = await eventPromise

            expect(event.detail.startDate).to.equal('2020-01-01')
            expect(event.detail.endDate).to.equal('2030-12-31')
            expect(formatDate(el.selectedStart)).to.equal('2020-01-01')
            expect(formatDate(el.selectedEnd)).to.equal('2030-12-31')
        })
    })

    describe('Time Selection', () => {
        it('should show time picker when enable-time is true', async () => {
            const el: any = await fixture(html`
                <terra-date-picker enable-time inline></terra-date-picker>
            `)
            await elementUpdated(el)

            const timePicker = el.shadowRoot?.querySelector('.date-picker__time')
            expect(timePicker).to.exist
        })

        it('should initialize time from start-date when enable-time is true', async () => {
            // Mock timezone to Pacific Daylight Time (PDT, UTC-7)
            // For March 20, 2024, DST applies, so PDT offset is 420 minutes (7 hours behind UTC)
            const restoreTimezone = mockTimezoneOffset(7 * 60)

            try {
                const el: any = await fixture(html`
                    <terra-date-picker
                        enable-time
                        inline
                        start-date="2024-03-20T14:30:00Z"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                // 14:30 UTC in 24-hour format
                expect(el.startHour).to.equal(14)
                expect(el.startMinute).to.equal(30)
            } finally {
                restoreTimezone()
            }
        })

        it('should emit time in ISO format when enable-time is true', async () => {
            const el: any = await fixture(html`
                <terra-date-picker enable-time inline></terra-date-picker>
            `)
            await elementUpdated(el)

            // Select a date
            const date = new Date(2024, 2, 15)
            const dateButton = findDateButton(el, date, true)
            const eventPromise = oneEvent(el, 'terra-date-range-change')
            dateButton!.click()
            const event = await eventPromise

            // Should be ISO format with time
            expect(event.detail.startDate).to.include('T')
            expect(event.detail.startDate).to.include('Z')
        })

        it('should accept 24-hour time input (0-23)', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    start-date="2024-03-20"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const hourInput = el.shadowRoot?.querySelector(
                '.date-picker__time-input'
            ) as HTMLInputElement

            // Test setting hour to 0 (midnight)
            hourInput.value = '0'
            hourInput.dispatchEvent(new Event('input'))
            await elementUpdated(el)
            expect(el.startHour).to.equal(0)

            // Test setting hour to 23 (11 PM)
            hourInput.value = '23'
            hourInput.dispatchEvent(new Event('input'))
            await elementUpdated(el)
            expect(el.startHour).to.equal(23)

            // Test mid-range hour
            hourInput.value = '14'
            hourInput.dispatchEvent(new Event('input'))
            await elementUpdated(el)
            expect(el.startHour).to.equal(14)
        })

        it('should reject invalid hour values outside 0-23 range', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    start-date="2024-03-20"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const hourInput = el.shadowRoot?.querySelector(
                '.date-picker__time-input'
            ) as HTMLInputElement

            const initialHour = el.startHour

            // Try to set hour to 24 (invalid)
            hourInput.value = '24'
            hourInput.dispatchEvent(new Event('input'))
            await elementUpdated(el)

            // Should revert to previous value
            expect(el.startHour).to.equal(initialHour)

            // Try to set hour to -1 (invalid)
            hourInput.value = '-1'
            hourInput.dispatchEvent(new Event('input'))
            await elementUpdated(el)

            // Should still be at initial value
            expect(el.startHour).to.equal(initialHour)
        })

        it('should increment hour with up spinner and wrap at 23', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    start-date="2024-03-20"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            // Set hour to 22
            el.startHour = 22
            await elementUpdated(el)

            const spinners = el.shadowRoot?.querySelectorAll(
                '.date-picker__time-spinner'
            )
            const upButton = spinners?.[0] as HTMLElement

            // Click up to go to 23
            upButton.click()
            await elementUpdated(el)
            expect(el.startHour).to.equal(23)

            // Click up again to wrap to 0
            upButton.click()
            await elementUpdated(el)
            expect(el.startHour).to.equal(0)
        })

        it('should decrement hour with down spinner and wrap at 0', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    start-date="2024-03-20"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            // Set hour to 1
            el.startHour = 1
            await elementUpdated(el)

            const spinners = el.shadowRoot?.querySelectorAll(
                '.date-picker__time-spinner'
            )
            const downButton = spinners?.[1] as HTMLElement

            // Click down to go to 0
            downButton.click()
            await elementUpdated(el)
            expect(el.startHour).to.equal(0)

            // Click down again to wrap to 23
            downButton.click()
            await elementUpdated(el)
            expect(el.startHour).to.equal(23)
        })

        it('should update minutes independently from hours', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    start-date="2024-03-20"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            el.startHour = 10
            el.startMinute = 30
            await elementUpdated(el)

            const inputs = el.shadowRoot?.querySelectorAll(
                '.date-picker__time-input'
            ) as NodeListOf<HTMLInputElement>
            const minuteInput = inputs[1]

            // Change minutes
            minuteInput.value = '45'
            minuteInput.dispatchEvent(new Event('input'))
            await elementUpdated(el)

            // Hour should remain unchanged, minute should update
            expect(el.startHour).to.equal(10)
            expect(el.startMinute).to.equal(45)
        })

        it('should display selected time in input field', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    start-date="2024-03-20"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            // Set specific time
            el.startHour = 14
            el.startMinute = 30
            await elementUpdated(el)

            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.include('14:30')
        })

        it('should preserve time when changing date', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    start-date="2024-03-20T14:30:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(el.startHour).to.equal(14)
            expect(el.startMinute).to.equal(30)

            // Select a different date
            const newDate = new Date(2024, 2, 25)
            await selectDate(el, newDate, true)

            // Time should remain unchanged
            expect(el.startHour).to.equal(14)
            expect(el.startMinute).to.equal(30)
        })

        it('should handle range mode with different times for start and end', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    range
                    start-date="2024-03-20T10:00:00Z"
                    end-date="2024-03-22T15:30:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(el.startHour).to.equal(10)
            expect(el.startMinute).to.equal(0)
            expect(el.endHour).to.equal(15)
            expect(el.endMinute).to.equal(30)

            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.include('10:00:00')
            expect(input?.value).to.include('15:30:00')
        })

        it('should emit correct UTC time when time is changed', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    start-date="2024-03-20"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            // Set time to 14:30
            el.startHour = 14
            el.startMinute = 30
            await elementUpdated(el)

            const eventPromise = oneEvent(el, 'terra-date-range-change')

            // Trigger change by selecting the same date again
            const date = new Date(2024, 2, 20)
            await selectDate(el, date, true)

            const event = await eventPromise

            // Should emit time in UTC
            expect(event.detail.startDate).to.include('T14:30:00')
            expect(event.detail.startDate).to.include('Z')
        })

        it('should handle midnight (00:00) correctly', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    start-date="2024-03-20T00:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(el.startHour).to.equal(0)
            expect(el.startMinute).to.equal(0)

            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.include('00:00:00')
        })

        it('should handle end of day (23:59) correctly', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    start-date="2024-03-20T23:59:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(el.startHour).to.equal(23)
            expect(el.startMinute).to.equal(59)

            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.include('23:59:00')
        })

        it('should validate end time >= start time when selecting same day in range mode', async () => {
            const el: any = await fixture(html`
                <terra-date-picker enable-time inline range></terra-date-picker>
            `)
            await elementUpdated(el)

            // Set times where end < start
            el.startHour = 16
            el.startMinute = 6
            el.endHour = 16
            el.endMinute = 0
            await elementUpdated(el)

            let invalidEventFired = false
            let invalidMessage = ''
            el.addEventListener('terra-date-selection-invalid', (e: any) => {
                invalidEventFired = true
                invalidMessage = e.detail.message
            })

            const eventPromise = oneEvent(el, 'terra-date-range-change')

            // Select same day for start
            const date1 = new Date(2024, 2, 15)
            await selectDate(el, date1, true)

            // Select same day for end (should allow selection but emit warning)
            const date2 = new Date(2024, 2, 15)
            await selectDate(el, date2, true)

            // Should still emit the change event
            const event = await eventPromise
            expect(event.detail.startDate).to.include('2024-03-15')
            expect(event.detail.endDate).to.include('2024-03-15')

            // But should also emit invalid event
            expect(invalidEventFired).to.be.true
            expect(invalidMessage).to.include('End time is before start time')

            // Range should still be set
            expect(el.selectedStart).to.not.be.null
            expect(el.selectedEnd).to.not.be.null
        })

        it('should allow same day selection when end time >= start time', async () => {
            const el: any = await fixture(html`
                <terra-date-picker enable-time inline range></terra-date-picker>
            `)
            await elementUpdated(el)

            // Set times where end >= start
            el.startHour = 10
            el.startMinute = 0
            el.startSecond = 0
            el.endHour = 16
            el.endMinute = 30
            el.endSecond = 59
            await elementUpdated(el)

            let invalidEventFired = false
            el.addEventListener('terra-date-selection-invalid', () => {
                invalidEventFired = true
            })

            const eventPromise = oneEvent(el, 'terra-date-range-change')

            // Select same day for start
            const date1 = new Date(2024, 2, 15)
            await selectDate(el, date1, true)

            // Select same day for end (should work fine)
            const date2 = new Date(2024, 2, 15)
            await selectDate(el, date2, true)

            expect(invalidEventFired).to.be.false

            const event = await eventPromise
            expect(event.detail.startDate).to.include('2024-03-15')
            expect(event.detail.startDate).to.include('T10:00:00')
            expect(event.detail.endDate).to.include('2024-03-15')
            expect(event.detail.endDate).to.include('T16:30:59')
        })

        it('should validate end time when manually entering same date in split inputs', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    inline
                    range
                    split-inputs
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            // Set times where end < start
            el.startHour = 16
            el.startMinute = 6
            el.startSecond = 0
            el.endHour = 16
            el.endMinute = 0
            el.endSecond = 0
            await elementUpdated(el)

            const inputs = el.shadowRoot?.querySelectorAll('terra-input')
            const startInput = inputs?.[0]
            const endInput = inputs?.[1]

            // Type same date for start
            startInput!.value = '2024-03-15'
            startInput!.dispatchEvent(
                new Event('terra-blur', { bubbles: true, composed: true })
            )
            await elementUpdated(el)

            // Type same date for end (should trigger validation)
            endInput!.value = '2024-03-15'
            endInput!.dispatchEvent(
                new Event('terra-blur', { bubbles: true, composed: true })
            )
            await elementUpdated(el)

            expect(endInput!.validationMessage).to.include(
                'End time must be after start time'
            )
        })

        it('should support seconds in time picker', async () => {
            const el: any = await fixture(html`
                <terra-date-picker enable-time inline></terra-date-picker>
            `)
            await elementUpdated(el)

            // Select a date first to initialize
            const testDate = new Date(2024, 5, 10)
            await selectDate(el, testDate)
            await elementUpdated(el)

            // Set specific seconds value
            el.startSecond = 42
            await elementUpdated(el)

            // Verify seconds state is set correctly
            expect(el.startSecond).to.equal(42)

            // Get the display value through the input
            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.include(':00:42')
        })

        it('should default end time seconds to 59', async () => {
            const el: any = await fixture(html`
                <terra-date-picker enable-time inline range></terra-date-picker>
            `)
            await elementUpdated(el)

            // Verify default end seconds is 59
            expect(el.endSecond).to.equal(59)
            expect(el.endMinute).to.equal(59)
            expect(el.endHour).to.equal(23)

            // Verify default start seconds is 0
            expect(el.startSecond).to.equal(0)
            expect(el.startMinute).to.equal(0)
            expect(el.startHour).to.equal(0)
        })
    })

    describe('Timezone and Preset Time Handling', () => {
        it('should normalize preset times to midnight and 23:59:59 in the configured timezone', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    enable-time
                    show-presets
                    range
                    timezone="UTC"
                    inline
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const eventPromise = oneEvent(el, 'terra-date-range-change')
            const presetButtons = el.shadowRoot?.querySelectorAll(
                '.date-picker__preset'
            )

            const todayPreset = Array.from(presetButtons || []).find(
                (btn: any) => btn.textContent?.trim() === 'Today'
            ) as HTMLElement

            // Click preset
            todayPreset.click()
            await elementUpdated(el)

            const event = await eventPromise

            // Verify emitted times align precisely with midnight and 23:59:59 bounds
            expect(event.detail.startDate).to.include('T00:00:00')
            expect(event.detail.endDate).to.include('T23:59:59')
        })

        it('should correctly roll over the UTC day when local time plus offset exceeds midnight', async () => {
            const el = await fixture<TerraDatePicker>(html`
                <terra-date-picker
                    enable-time
                    range
                    timezone="America/New_York"
                    start-date="2025-02-24"
                    end-date="2025-02-24"
                    inline
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const timeInputs = el.shadowRoot!.querySelectorAll<HTMLInputElement>(
                '.date-picker__time-input'
            )
            const startHourInput = timeInputs[0]

            const eventPromise = oneEvent(el, 'terra-date-range-change')

            // Entering 22:00 in America/New_York (UTC-5) shifts UTC time to 03:00 the next day
            startHourInput.value = '22'
            startHourInput.dispatchEvent(new Event('input', { bubbles: true }))

            const event = (await eventPromise) as CustomEvent<{
                startDate: string
                endDate: string
            }>

            expect(event.detail.startDate).to.include('2025-02-25')
            expect(event.detail.endDate).to.include('2025-02-25')
        })
    })

    describe('Split Inputs', () => {
        it('should show two inputs when split-inputs and range are true', async () => {
            const el: any = await fixture(html`
                <terra-date-picker range split-inputs inline></terra-date-picker>
            `)
            await elementUpdated(el)

            const inputs = el.shadowRoot?.querySelectorAll('terra-input')
            expect(inputs?.length).to.equal(2)
        })

        it('should use custom start-label and end-label', async () => {
            const el: any = await fixture(html`
                <terra-date-picker
                    range
                    split-inputs
                    start-label="From"
                    end-label="To"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const inputs = el.shadowRoot?.querySelectorAll('terra-input')
            expect(inputs?.[0]?.label).to.equal('From')
            expect(inputs?.[1]?.label).to.equal('To')
        })
    })

    describe('Inline Mode', () => {
        it('should show calendar when inline is true', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(el.isOpen).to.be.true
            const calendar = el.shadowRoot?.querySelector('.calendar')
            expect(calendar).to.exist
        })

        it('should not close calendar after selection when inline is true', async () => {
            const el: any = await fixture(html`
                <terra-date-picker inline></terra-date-picker>
            `)
            await elementUpdated(el)

            const date = new Date(2024, 2, 15)
            const dateButton = findDateButton(el, date, true)
            dateButton!.click()
            await elementUpdated(el)

            expect(el.isOpen).to.be.true
        })
    })

    describe('State Management', () => {
        it('should track isSelectingRange during range selection', async () => {
            const el: any = await fixture(html`
                <terra-date-picker range inline></terra-date-picker>
            `)
            await elementUpdated(el)

            // Select start date
            const startDate = new Date(2024, 2, 15)
            const startButton = findDateButton(el, startDate, true)
            startButton!.click()
            await elementUpdated(el)

            expect(el.isSelectingRange).to.be.true

            // Select end date
            const endDate = new Date(2024, 2, 20)
            const endButton = findDateButton(el, endDate, true)
            endButton!.click()
            await elementUpdated(el)

            expect(el.isSelectingRange).to.be.false
        })

        it('should track hoverDate during range selection', async () => {
            const el: any = await fixture(html`
                <terra-date-picker range inline></terra-date-picker>
            `)
            await elementUpdated(el)

            // Select start date
            const startDate = new Date(2024, 2, 15)
            const startButton = findDateButton(el, startDate, true)
            startButton!.click()
            await elementUpdated(el)

            // Hover over another date
            const hoverDate = new Date(2024, 2, 18)
            const hoverButton = findDateButton(el, hoverDate, true)
            hoverButton?.dispatchEvent(new MouseEvent('mouseenter'))
            await elementUpdated(el)

            expect(el.hoverDate).to.not.be.null
        })
    })

    describe('Date Validation', () => {
        describe('Without min/max dates', () => {
            it('should accept any date when no min/max is set', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker inline split-inputs range></terra-date-picker>
                `)
                await elementUpdated(el)

                const startInput = el.shadowRoot?.querySelectorAll('terra-input')[0]
                expect(startInput).to.exist

                // Type a date
                startInput!.value = '2020-01-01'
                startInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                // Should not have validation error
                expect(startInput!.validationMessage).to.equal('')
            })

            it('should accept any date clicked from calendar when no min/max is set', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker inline></terra-date-picker>
                `)
                await elementUpdated(el)

                const listener = oneEvent(el, 'terra-date-range-change')

                // Click any date
                const date = new Date(2020, 0, 15)
                await selectDate(el, date, true)

                const { detail } = await listener
                expect(detail.startDate).to.contain('2020-01-15')
            })
        })

        describe('With min/max dates (date only)', () => {
            it('should reject manually entered date before minDate', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        split-inputs
                        range
                        min-date="2024-01-10"
                        max-date="2024-12-31"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const startInput = el.shadowRoot?.querySelectorAll('terra-input')[0]

                // Type a date before minDate
                startInput!.value = '2024-01-05'
                startInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                // Should have validation error
                expect(startInput!.validationMessage).to.contain('on or after')
            })

            it('should reject manually entered date after maxDate', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        split-inputs
                        range
                        min-date="2024-01-01"
                        max-date="2024-12-31"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const endInput = el.shadowRoot?.querySelectorAll('terra-input')[1]

                // Type a date after maxDate
                endInput!.value = '2025-01-15'
                endInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                // Should have validation error
                expect(endInput!.validationMessage).to.contain('on or before')
            })

            it('should accept manually entered date within min/max range', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        split-inputs
                        range
                        min-date="2024-01-01"
                        max-date="2024-12-31"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const startInput = el.shadowRoot?.querySelectorAll('terra-input')[0]

                // Type a date within range
                startInput!.value = '2024-06-15'
                startInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                // Should not have validation error
                expect(startInput!.validationMessage).to.equal('')
            })

            it('should emit invalid event when clicking disabled date before minDate', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        min-date="2024-03-10"
                        max-date="2024-12-31"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                let invalidEventFired = false
                el.addEventListener('terra-date-selection-invalid', () => {
                    invalidEventFired = true
                })

                // Directly call selectDate with a date before minDate
                const disabledDate = new Date(2024, 2, 5) // March 5
                el.selectDate(disabledDate)
                await elementUpdated(el)

                expect(invalidEventFired).to.be.true
            })

            it('should not select date when clicking disabled date after maxDate', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        min-date="2024-01-01"
                        max-date="2024-03-15"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                let invalidEventFired = false
                el.addEventListener('terra-date-selection-invalid', () => {
                    invalidEventFired = true
                })

                // Directly call selectDate with a date after maxDate
                const disabledDate = new Date(2024, 2, 20) // March 20
                el.selectDate(disabledDate)
                await elementUpdated(el)

                expect(invalidEventFired).to.be.true
                expect(el.selectedStart).to.be.null
            })

            it('should accept clicking valid date within min/max range', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        min-date="2024-01-01"
                        max-date="2024-12-31"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const listener = oneEvent(el, 'terra-date-range-change')

                // Click a valid date
                const validDate = new Date(2024, 5, 15) // June 15
                await selectDate(el, validDate, true)

                const { detail } = await listener
                expect(detail.startDate).to.contain('2024-06-15')
            })
        })

        describe('With time enabled (no min/max)', () => {
            it('should accept manually entered datetime', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        split-inputs
                        range
                        enable-time
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const startInput = el.shadowRoot?.querySelectorAll('terra-input')[0]

                // Type a datetime
                startInput!.value = '2024-06-15 14:30:00'
                startInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                // Should not have validation error
                expect(startInput!.validationMessage).to.equal('')
            })
        })

        describe('With time enabled and min/max dates', () => {
            it('should reject manually entered time before minDate with time', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        split-inputs
                        range
                        enable-time
                        min-date="2024-06-15T00:00:00.000Z"
                        max-date="2024-06-16T23:59:59.000Z"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const startInput = el.shadowRoot?.querySelectorAll('terra-input')[0]

                // Type a date before minDate
                startInput!.value = '2024-06-14 10:00:00'
                startInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                // Should have validation error
                expect(startInput!.validationMessage).to.contain('on or after')
            })

            it('should reject manually entered time after maxDate with time', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        split-inputs
                        range
                        enable-time
                        min-date="2024-06-15T00:00:00.000Z"
                        max-date="2024-06-16T23:59:59.000Z"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const endInput = el.shadowRoot?.querySelectorAll('terra-input')[1]

                // Type a date after maxDate
                endInput!.value = '2024-06-17 10:00:00'
                endInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                // Should have validation error
                expect(endInput!.validationMessage).to.contain('on or before')
            })

            it('should accept manually entered time within min/max datetime range', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        split-inputs
                        range
                        enable-time
                        min-date="2024-06-15T00:00:00.000Z"
                        max-date="2024-06-16T23:59:59.000Z"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const startInput = el.shadowRoot?.querySelectorAll('terra-input')[0]

                // Type a datetime within range
                startInput!.value = '2024-06-15 12:00:00'
                startInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                // Should not have validation error
                expect(startInput!.validationMessage).to.equal('')
            })

            it('should clear validation errors when clicking valid date from calendar', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        split-inputs
                        range
                        enable-time
                        min-date="2024-06-15T00:00:00.000Z"
                        max-date="2024-06-20T23:59:59.000Z"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const startInput = el.shadowRoot?.querySelectorAll('terra-input')[0]

                // First, create an error by typing invalid date
                startInput!.value = '2024-06-10 10:00:00'
                startInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                expect(startInput!.validationMessage).to.not.equal('')

                // Now click a valid date
                const validDate = new Date(2024, 5, 16) // June 16
                await selectDate(el, validDate, true)
                await elementUpdated(el)

                // Validation error should be cleared
                expect(startInput!.validationMessage).to.equal('')
            })

            it('should reject time before minDate time on the same calendar day', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        enable-time
                        min-date="2024-01-01T12:00:00Z"
                        max-date="2024-01-10T12:00:00Z"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const input = el.shadowRoot?.querySelector('terra-input')

                input!.value = '2024-01-01 00:00:00'
                input!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                expect(input!.validationMessage).to.contain('on or after')

                input!.value = '2024-01-01 12:00:00'
                input!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                expect(input!.validationMessage).to.equal('')
            })

            it('should reject time after maxDate time on the same calendar day', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        split-inputs
                        range
                        enable-time
                        min-date="2024-01-01T12:00:00Z"
                        max-date="2024-01-10T12:00:00Z"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const endInput = el.shadowRoot?.querySelectorAll('terra-input')[1]

                endInput!.value = '2024-01-10 18:00:00'
                endInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                expect(endInput!.validationMessage).to.contain('on or before')

                endInput!.value = '2024-01-10 12:00:00'
                endInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                expect(endInput!.validationMessage).to.equal('')
            })

            it('should validate instant bounds in the configured timezone without disabling the boundary day', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        enable-time
                        timezone="America/New_York"
                        min-date="2024-01-01T12:00:00Z"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                // Jan 1 should remain clickable on the calendar (only times before 07:00 EST are disallowed)
                const jan1Button = Array.from(
                    el.shadowRoot?.querySelectorAll('.calendar__day') || []
                ).find(
                    btn =>
                        !btn.classList.contains('calendar__day--outside') &&
                        btn.textContent?.trim() === '1'
                ) as HTMLButtonElement | undefined
                expect(jan1Button?.disabled).to.be.false

                const input = el.shadowRoot?.querySelector('terra-input')

                // 06:59:59 EST == 11:59:59Z (< 12:00:00Z)
                input!.value = '2024-01-01 06:59:59'
                input!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)
                expect(input!.validationMessage).to.contain('on or after')

                // 07:00:00 EST == 12:00:00Z
                input!.value = '2024-01-01 07:00:00'
                input!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)
                expect(input!.validationMessage).to.equal('')
            })
        })

        describe('Edge cases', () => {
            it('should handle empty input gracefully', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker
                        inline
                        split-inputs
                        range
                        min-date="2024-01-01"
                        max-date="2024-12-31"
                    ></terra-date-picker>
                `)
                await elementUpdated(el)

                const startInput = el.shadowRoot?.querySelectorAll('terra-input')[0]

                // Type empty and blur
                startInput!.value = ''
                startInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                // Should not have validation error
                expect(startInput!.validationMessage).to.equal('')
                expect(el.selectedStart).to.be.null
            })

            it('should handle invalid date format', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker inline split-inputs range></terra-date-picker>
                `)
                await elementUpdated(el)

                const startInput = el.shadowRoot?.querySelectorAll('terra-input')[0]

                // Type invalid format
                startInput!.value = 'not-a-date'
                startInput!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)

                // Should have validation error
                expect(startInput!.validationMessage).to.contain('Invalid')
            })
        })

        describe('Range separator formats', () => {
            // Helper: set the combined (non-split) range input value and blur
            async function blurRangeInput(el: TerraDatePicker, value: string) {
                const input = el.shadowRoot?.querySelector('terra-input')
                input!.value = value
                input!.dispatchEvent(new Event('terra-blur'))
                await elementUpdated(el)
                return input
            }

            it('should accept en-dash with spaces (YYYY-MM-DD \u2013 YYYY-MM-DD)', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker inline range></terra-date-picker>
                `)
                await elementUpdated(el)

                const input = await blurRangeInput(el, '2024-03-15 \u2013 2024-03-16')

                expect(input!.validationMessage).to.equal('')
                expect(formatDate((el as any).selectedStart)).to.equal('2024-03-15')
                expect(formatDate((el as any).selectedEnd)).to.equal('2024-03-16')
            })

            it('should accept en-dash without spaces (YYYY-MM-DD\u2013YYYY-MM-DD)', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker inline range></terra-date-picker>
                `)
                await elementUpdated(el)

                const input = await blurRangeInput(el, '2024-03-15\u20132024-03-16')

                expect(input!.validationMessage).to.equal('')
                expect(formatDate((el as any).selectedStart)).to.equal('2024-03-15')
                expect(formatDate((el as any).selectedEnd)).to.equal('2024-03-16')
            })

            it('should accept hyphen with spaces (YYYY-MM-DD - YYYY-MM-DD)', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker inline range></terra-date-picker>
                `)
                await elementUpdated(el)

                const input = await blurRangeInput(el, '2024-03-15 - 2024-03-16')

                expect(input!.validationMessage).to.equal('')
                expect(formatDate((el as any).selectedStart)).to.equal('2024-03-15')
                expect(formatDate((el as any).selectedEnd)).to.equal('2024-03-16')
            })

            it('should accept bare hyphen without spaces (YYYY-MM-DDYYYY-MM-DD)', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker inline range></terra-date-picker>
                `)
                await elementUpdated(el)

                const input = await blurRangeInput(el, '2024-03-15-2024-03-16')

                expect(input!.validationMessage).to.equal('')
                expect(formatDate((el as any).selectedStart)).to.equal('2024-03-15')
                expect(formatDate((el as any).selectedEnd)).to.equal('2024-03-16')
            })

            it('should emit correct dates for all separator formats', async () => {
                const cases = [
                    '2024-03-15 \u2013 2024-03-16', // en-dash with spaces
                    '2024-03-15\u20132024-03-16', // en-dash without spaces
                    '2024-03-15 - 2024-03-16', // hyphen with spaces
                    '2024-03-15-2024-03-16', // bare hyphen
                ]

                for (const value of cases) {
                    const el = await fixture<TerraDatePicker>(html`
                        <terra-date-picker inline range></terra-date-picker>
                    `)
                    await elementUpdated(el)

                    const input = el.shadowRoot?.querySelector('terra-input')
                    const eventPromise = oneEvent(el, 'terra-date-range-change')
                    input!.value = value
                    input!.dispatchEvent(new Event('terra-blur'))

                    const event = await eventPromise
                    expect(
                        event.detail.startDate,
                        `startDate for "${value}"`
                    ).to.equal('2024-03-15')
                    expect(event.detail.endDate, `endDate for "${value}"`).to.equal(
                        '2024-03-16'
                    )
                }
            })

            it('should show validation error for completely invalid range format', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker inline range></terra-date-picker>
                `)
                await elementUpdated(el)

                const input = await blurRangeInput(el, 'not-a-date')

                expect(input!.validationMessage).to.not.equal('')
            })

            it('should show validation error when only one date is provided', async () => {
                const el = await fixture<TerraDatePicker>(html`
                    <terra-date-picker inline range></terra-date-picker>
                `)
                await elementUpdated(el)

                const input = await blurRangeInput(el, '2024-03-15')

                expect(input!.validationMessage).to.not.equal('')
            })
        })
    })

    describe('Timezone Display', () => {
        it('should accept timezone property', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    timezone="America/New_York"
                ></terra-date-picker>
            `)
            expect((el as any).timezone).to.equal('America/New_York')
        })

        it('should not break with an invalid timezone string', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    show-presets
                    inline
                    range
                    timezone="Not/AValid/Timezone"
                    start-date="2024-03-20T15:00:00Z"
                    end-date="2024-03-22T18:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            // Component should render; offset safely falls back to UTC (offset 0)
            expect(el).to.exist
            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.include('2024-03-20 15:00:00')

            // Presets should render without throwing RangeError
            const presets = el.shadowRoot?.querySelectorAll('.date-picker__preset')
            expect(presets?.length).to.be.greaterThan(0)

            // Selecting a date / triggering change should safely emit UTC ISO strings
            const eventPromise = oneEvent(el, 'terra-date-range-change')
            input?.dispatchEvent(new CustomEvent('terra-blur'))
            const event = await eventPromise
            expect(event.detail.startDate).to.equal('2024-03-20T15:00:00.000Z')
        })

        it('should shift displayed time by timezone offset', async () => {
            // UTC 15:00 → America/New_York EST = UTC-5 → 10:00
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="America/New_York"
                    start-date="2024-01-20T15:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const input = el.shadowRoot?.querySelector('terra-input')
            // UTC 15:00 minus 5h = display 10:00 for EST
            expect(input?.value).to.include('10:00:00')
        })

        it('should emit UTC value unchanged regardless of timezone', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="America/New_York"
                    start-date="2024-01-20T15:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const listener = oneEvent(el, 'terra-date-range-change')
            const input = el.shadowRoot?.querySelector('terra-input')
            input?.dispatchEvent(new CustomEvent('terra-blur'))
            const { detail } = await listener
            // Emitted ISO string should be UTC (ends with Z)
            expect(detail.startDate).to.match(/Z$/)
        })
    })

    describe('12-Hour Format', () => {
        it('should accept twelve-hour attribute', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker enable-time twelve-hour></terra-date-picker>
            `)
            expect((el as any).twelveHour).to.be.true
        })

        it('should default twelveHour to false', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker enable-time></terra-date-picker>
            `)
            expect((el as any).twelveHour).to.be.false
        })

        it('should display AM period for hours 0-11', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    twelve-hour
                    start-date="2024-03-20T09:30:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.include('AM')
            expect(input?.value).to.include('09:30:00')
        })

        it('should display PM period for hours 12-23', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    twelve-hour
                    start-date="2024-03-20T15:30:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.include('PM')
            // 15:00 UTC → 03:30:00 in 12h display
            expect(input?.value).to.include('03:30:00')
        })

        it('togglePeriod flips start AM to PM and keeps UTC correct', async () => {
            // UTC 09:00 → AM in 12h; toggle → PM → UTC 21:00
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    inline
                    enable-time
                    twelve-hour
                    start-date="2024-03-20T09:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const periodBtn = el.shadowRoot?.querySelector<HTMLButtonElement>(
                '.date-picker__time-period'
            )
            expect(periodBtn?.textContent?.trim()).to.equal('AM')

            const changePromise = oneEvent(el, 'terra-date-range-change')
            periodBtn?.click()
            const event = await changePromise
            await elementUpdated(el)

            expect(periodBtn?.textContent?.trim()).to.equal('PM')
            expect(event.detail.startDate).to.include('21:00:00')
        })

        it('AM/PM button renders in time picker when twelve-hour is set', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker enable-time twelve-hour></terra-date-picker>
            `)
            await elementUpdated(el)
            // Open the picker
            const trigger = el.shadowRoot?.querySelector<HTMLElement>(
                '.date-picker__trigger'
            )
            trigger?.click()
            await elementUpdated(el)
            const periodBtn = el.shadowRoot?.querySelector(
                '.date-picker__time-period'
            )
            expect(periodBtn).to.exist
        })

        it('emits UTC 24h value when twelve-hour mode is active', async () => {
            // UTC 15:00 = 3 PM in 12h; emitted startDate should be UTC ISO with hour 15
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    twelve-hour
                    start-date="2024-03-20T15:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const listener = oneEvent(el, 'terra-date-range-change')
            const input = el.shadowRoot?.querySelector('terra-input')
            input?.dispatchEvent(new CustomEvent('terra-blur'))
            const { detail } = await listener
            expect(detail.startDate).to.match(/T15:00:00\.000Z$/)
        })
    })

    describe('Timezone + 12-Hour Combined', () => {
        it('should apply timezone offset then format as 12h', async () => {
            // UTC 00:30 → America/New_York EST = UTC-5 → 19:30 prev day (but same Date used)
            // UTC 15:30 → EST = 10:30 AM
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="America/New_York"
                    twelve-hour
                    start-date="2024-01-20T15:30:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const input = el.shadowRoot?.querySelector('terra-input')
            // UTC 15:30 minus 5h (EST) = 10:30 → 10:30:00 AM
            expect(input?.value).to.include('10:30:00')
            expect(input?.value).to.include('AM')
        })

        it('emits UTC regardless of timezone + twelve-hour combination', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="America/New_York"
                    twelve-hour
                    start-date="2024-01-20T15:30:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const listener = oneEvent(el, 'terra-date-range-change')
            const input = el.shadowRoot?.querySelector('terra-input')
            input?.dispatchEvent(new CustomEvent('terra-blur'))
            const { detail } = await listener
            expect(detail.startDate).to.match(/T15:30:00\.000Z$/)
        })
    })

    describe('timezone signifier badge', () => {
        it('does not display badge when enable-time is false', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker start-date="2024-03-20"></terra-date-picker>
            `)
            await elementUpdated(el)
            const badge = el.shadowRoot?.querySelector('.date-picker__timezone-badge')
            expect(badge).to.be.null
        })

        it('displays UTC badge by default when enable-time is true', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    start-date="2024-03-20T10:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const badge = el.shadowRoot?.querySelector('.date-picker__timezone-badge')
            expect(badge).to.exist
            expect(badge?.tagName.toLowerCase()).to.equal('terra-badge')
            expect(badge?.getAttribute('size')).to.equal('small')
            expect(badge?.getAttribute('variant')).to.equal('neutral')
            expect(badge?.hasAttribute('pill')).to.be.true
            expect(badge?.getAttribute('role')).to.equal('presentation')
            expect(badge?.textContent?.trim()).to.equal('UTC')
            expect(badge?.getAttribute('title')).to.equal(
                'Coordinated Universal Time (UTC)'
            )
        })

        it('displays configured timezone abbreviation when timezone is set', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="America/New_York"
                    start-date="2024-07-20T10:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const badge = el.shadowRoot?.querySelector('.date-picker__timezone-badge')
            expect(badge).to.exist
            expect(badge?.textContent?.trim()).to.equal('EDT')
            expect(badge?.getAttribute('title')).to.contain('America/New_York')
        })

        it('falls back to UTC badge when configured timezone is invalid', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="Invalid/Timezone"
                    start-date="2024-07-20T10:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const badge = el.shadowRoot?.querySelector('.date-picker__timezone-badge')
            expect(badge).to.exist
            expect(badge?.textContent?.trim()).to.equal('UTC')
            expect(badge?.getAttribute('title')).to.equal(
                'Coordinated Universal Time (UTC)'
            )
        })

        it('does not display badge when hide-timezone is set', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    hide-timezone
                    timezone="America/New_York"
                    start-date="2024-03-20T10:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const badge = el.shadowRoot?.querySelector('.date-picker__timezone-badge')
            expect(badge).to.be.null
        })

        it('displays timezone badges on both inputs when split-inputs is true', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    range
                    split-inputs
                    enable-time
                    timezone="America/New_York"
                    start-date="2024-07-20T10:00:00Z"
                    end-date="2024-07-25T15:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const badges = el.shadowRoot?.querySelectorAll(
                '.date-picker__timezone-badge'
            )
            expect(badges?.length).to.equal(2)
            expect(badges?.[0].textContent?.trim()).to.equal('EDT')
            expect(badges?.[1].textContent?.trim()).to.equal('EDT')
        })

        it('displays distinct DST abbreviations across split inputs when range spans DST', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    range
                    split-inputs
                    enable-time
                    timezone="America/New_York"
                    start-date="2024-01-15T12:00:00Z"
                    end-date="2024-07-15T12:00:00Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)
            const badges = el.shadowRoot?.querySelectorAll(
                '.date-picker__timezone-badge'
            )
            expect(badges?.length).to.equal(2)
            expect(badges?.[0].textContent?.trim()).to.equal('EST')
            expect(badges?.[1].textContent?.trim()).to.equal('EDT')
        })
    })

    describe('Timezone & Calendar Rollover Fixes (PR #114 / GUUI-3777)', () => {
        it('Scenario 1 & 2: "Today" preset uses configured timezone, not browser local clock', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker show-presets inline timezone="Asia/Tokyo"></terra-date-picker>
            `)
            await elementUpdated(el)

            const todayPreset = Array.from(
                el.shadowRoot?.querySelectorAll('.date-picker__preset') || []
            ).find((btn: any) => btn.textContent?.trim() === 'Today') as HTMLElement

            expect(todayPreset, 'Today preset button should exist').to.exist

            const eventPromise = oneEvent(el, 'terra-date-range-change')
            todayPreset.click()
            const event = await eventPromise

            const expectedTokyoDate =
                Temporal.Now.plainDateISO('Asia/Tokyo').toString()
            expect(event.detail.startDate).to.equal(expectedTokyoDate)
        })

        it('Scenario 3: 1st day of month in negative-offset timezone renders as current month (not outside)', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    inline
                    start-date="2024-12-01"
                    timezone="America/New_York"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const dayButtons = getCalendarDays(el, true)
            const dec1Btn = Array.from(dayButtons).find(btn => {
                return (
                    btn.textContent?.trim() === '1' &&
                    !btn.classList.contains('calendar__day--outside')
                )
            })

            expect(
                dec1Btn,
                'Dec 1 should be rendered inside December, not as an outside day'
            ).to.exist
            expect(dec1Btn?.classList.contains('calendar__day--selected')).to.be.true
        })

        it('Scenario 4 (Fall Back): Controlled round-trip preserves exact UTC instant across DST fall-back', async () => {
            // In America/New_York, DST ended Nov 3, 2024 (clocks turned back 1 hour from EDT to EST).
            // 2024-11-04T04:59:59.000Z corresponds to 2024-11-03 23:59:59 EST.
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="America/New_York"
                    start-date="2024-11-04T04:59:59.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const listener = oneEvent(el, 'terra-date-range-change')
            const input = el.shadowRoot?.querySelector('terra-input')
            input?.dispatchEvent(new CustomEvent('terra-blur'))
            const { detail } = await listener

            expect(detail.startDate).to.equal('2024-11-04T04:59:59.000Z')
        })

        it('Scenario 4 (Spring Forward): Controlled round-trip preserves exact UTC instant across DST spring-forward', async () => {
            // In America/New_York, DST started March 10, 2024 (clocks skipped from 2:00 to 3:00 EDT).
            // 2024-03-11T03:59:59.000Z corresponds to 2024-03-10 23:59:59 EDT.
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="America/New_York"
                    start-date="2024-03-11T03:59:59.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const listener = oneEvent(el, 'terra-date-range-change')
            const input = el.shadowRoot?.querySelector('terra-input')
            input?.dispatchEvent(new CustomEvent('terra-blur'))
            const { detail } = await listener

            expect(detail.startDate).to.equal('2024-03-11T03:59:59.000Z')
        })

        it('Scenario 5: Left and right calendar headers show distinct adjacent months on single-month range', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    range
                    inline
                    start-date="2024-05-10"
                    end-date="2024-05-12"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(getMonthYear(el.leftMonth)).to.equal('2024-05')
            expect(getMonthYear(el.rightMonth)).to.equal('2024-06')
        })

        it('Finding 1 (DST Spring Forward early morning): 06:30 UTC converts to 01:30 EST and round-trips exactly', async () => {
            // In America/New_York on 2024-03-10, DST starts at 02:00 (skipping to 03:00).
            // 2024-03-10T06:30:00.000Z is 01:30:00 EST (UTC-5), occurring BEFORE the 02:00 switch.
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="America/New_York"
                    start-date="2024-03-10T06:30:00.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.equal('2024-03-10 01:30:00')

            const listener = oneEvent(el, 'terra-date-range-change')
            input?.dispatchEvent(new CustomEvent('terra-blur'))
            const { detail } = await listener

            expect(detail.startDate).to.equal('2024-03-10T06:30:00.000Z')
        })

        it('Finding 1 (DST Fall Back early morning): 05:30 UTC converts to 01:30 EDT and round-trips exactly', async () => {
            // In America/New_York on 2024-11-03, DST ends at 02:00 (repeating 01:00-02:00 as EST).
            // 2024-11-03T05:30:00.000Z is 01:30:00 EDT (UTC-4), occurring BEFORE the 02:00 fall back.
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="America/New_York"
                    start-date="2024-11-03T05:30:00.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.equal('2024-11-03 01:30:00')

            const listener = oneEvent(el, 'terra-date-range-change')
            input?.dispatchEvent(new CustomEvent('terra-blur'))
            const { detail } = await listener

            expect(detail.startDate).to.equal('2024-11-03T05:30:00.000Z')
        })

        it('Finding 1 (DST Fall Back second 1:30 EST): 06:30 UTC converts to 01:30 EST and round-trips exactly', async () => {
            // In America/New_York on 2024-11-03, DST ends at 02:00 (repeating 01:00-02:00 as EST).
            // 2024-11-03T06:30:00.000Z is the SECOND occurrence of 01:30:00 (EST, UTC-5).
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="America/New_York"
                    start-date="2024-11-03T06:30:00.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.equal('2024-11-03 01:30:00')

            const listener = oneEvent(el, 'terra-date-range-change')
            input?.dispatchEvent(new CustomEvent('terra-blur'))
            const { detail } = await listener

            expect(detail.startDate).to.equal('2024-11-03T06:30:00.000Z')
        })

        it('Finding 2 (Custom Presets): accepts custom presets returning native Date objects and updates selection without throwing', async () => {
            const customPresets = [
                {
                    label: 'Mission Window',
                    getValue: () => ({
                        startDate: new Date('2024-06-01T00:00:00Z'),
                        endDate: new Date('2024-06-15T00:00:00Z'),
                    }),
                },
            ]
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    show-presets
                    inline
                    range
                    .presets=${customPresets}
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const presetBtn = Array.from(
                el.shadowRoot?.querySelectorAll('.date-picker__preset') || []
            ).find(
                (btn: any) => btn.textContent?.trim() === 'Mission Window'
            ) as HTMLElement

            expect(presetBtn, 'Custom preset button should be rendered').to.exist

            const eventPromise = oneEvent(el, 'terra-date-range-change')
            presetBtn.click()
            const event = await eventPromise

            expect(event.detail.startDate).to.equal('2024-06-01')
            expect(event.detail.endDate).to.equal('2024-06-15')
            expect(formatDate(el.selectedStart)).to.equal('2024-06-01')
            expect(formatDate(el.selectedEnd)).to.equal('2024-06-15')
        })

        it('Finding 3 (Reactive Timezone): changing timezone dynamically recalculates the selected calendar day and display value across midnight', async () => {
            // In UTC, 2024-01-01T02:00:00.000Z is Jan 1, 02:00.
            // In America/Los_Angeles (UTC-8), it corresponds to Dec 31, 2023 at 18:00.
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="UTC"
                    start-date="2024-01-01T02:00:00.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(formatDate(el.selectedStart)).to.equal('2024-01-01')
            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.equal('2024-01-01 02:00:00')

            // Dynamically change timezone to America/Los_Angeles
            el.timezone = 'America/Los_Angeles'
            await elementUpdated(el)

            expect(formatDate(el.selectedStart)).to.equal('2023-12-31')
            expect(input?.value).to.equal('2023-12-31 18:00:00')
        })

        it('Finding 3 (Reactive enableTime): toggling enableTime dynamically synchronizes time picker and display value', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    start-date="2024-01-01T15:30:00.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            expect(formatDate(el.selectedStart)).to.equal('2024-01-01')
            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.equal('2024-01-01')

            // Dynamically enable time
            el.enableTime = true
            await elementUpdated(el)

            expect(input?.value).to.equal('2024-01-01 15:30:00')
        })

        it('does not resurrect cleared dates when timezone or enableTime changes', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    range
                    enable-time
                    timezone="UTC"
                    start-date="2024-01-01T02:00:00.000Z"
                    end-date="2024-01-05T12:00:00.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            el.clear()
            await elementUpdated(el)
            expect(el.selectedStart).to.be.null
            expect(el.selectedEnd).to.be.null

            el.timezone = 'America/Los_Angeles'
            await elementUpdated(el)
            expect(el.selectedStart).to.be.null
            expect(el.selectedEnd).to.be.null

            el.enableTime = false
            await elementUpdated(el)
            el.enableTime = true
            await elementUpdated(el)
            expect(el.selectedStart).to.be.null
            expect(el.selectedEnd).to.be.null
        })

        it('preserves and converts user-picked selection when timezone or enableTime changes', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    enable-time
                    timezone="UTC"
                    start-date="2024-01-01T02:00:00.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            // User picks a different date without the host updating the start-date attribute
            el.selectDate(new Date(Date.UTC(2024, 0, 15)))
            await elementUpdated(el)
            expect(formatDate(el.selectedStart)).to.equal('2024-01-15')

            // Changing timezone converts the user's 2024-01-15 02:00:00 UTC -> 2024-01-14 18:00:00 LA
            // rather than reverting to the stale start-date prop (2024-01-01)
            el.timezone = 'America/Los_Angeles'
            await elementUpdated(el)
            expect(formatDate(el.selectedStart)).to.equal('2024-01-14')
            const input = el.shadowRoot?.querySelector('terra-input')
            expect(input?.value).to.equal('2024-01-14 18:00:00')

            // Toggling enableTime off and back on keeps the user's selection and time
            el.enableTime = false
            await elementUpdated(el)
            el.enableTime = true
            await elementUpdated(el)
            expect(formatDate(el.selectedStart)).to.equal('2024-01-14')
            expect(input?.value).to.equal('2024-01-14 18:00:00')
        })

        it('swaps same-day inverted times in combined range input', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker range enable-time></terra-date-picker>
            `)
            await elementUpdated(el)

            const input = el.shadowRoot?.querySelector('terra-input')
            const eventPromise = oneEvent(el, 'terra-date-range-change')

            input!.value = '2024-03-20 15:00:00 – 2024-03-20 10:00:00'
            input!.dispatchEvent(new Event('terra-blur'))
            const event = await eventPromise

            expect(event.detail.startDate).to.equal('2024-03-20T10:00:00.000Z')
            expect(event.detail.endDate).to.equal('2024-03-20T15:00:00.000Z')
            expect(input?.value).to.equal('2024-03-20 10:00:00 – 2024-03-20 15:00:00')
        })

        it('swaps both date and time together for cross-day inverted combined range input', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker range enable-time></terra-date-picker>
            `)
            await elementUpdated(el)

            const input = el.shadowRoot?.querySelector('terra-input')
            const eventPromise = oneEvent(el, 'terra-date-range-change')

            input!.value = '2024-03-25 10:00:00 – 2024-03-20 15:00:00'
            input!.dispatchEvent(new Event('terra-blur'))
            const event = await eventPromise

            expect(event.detail.startDate).to.equal('2024-03-20T15:00:00.000Z')
            expect(event.detail.endDate).to.equal('2024-03-25T10:00:00.000Z')
            expect(input?.value).to.equal('2024-03-20 15:00:00 – 2024-03-25 10:00:00')
        })

        it('keeps default start/end times when swapping date-only combined range input with enableTime', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker range enable-time></terra-date-picker>
            `)
            await elementUpdated(el)

            const input = el.shadowRoot?.querySelector('terra-input')
            const eventPromise = oneEvent(el, 'terra-date-range-change')

            input!.value = '2024-03-25 – 2024-03-20'
            input!.dispatchEvent(new Event('terra-blur'))
            const event = await eventPromise

            expect(event.detail.startDate).to.equal('2024-03-20T00:00:00.000Z')
            expect(event.detail.endDate).to.equal('2024-03-25T23:59:59.000Z')
            expect(input?.value).to.equal('2024-03-20 00:00:00 – 2024-03-25 23:59:59')
        })

        it('does not double-shift when timezone and enableTime change together or sequentially', async () => {
            // 1. Same-tick update: timezone + enableTime together
            const sameTick: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    timezone="UTC"
                    start-date="2024-01-01T02:00:00.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(sameTick)

            sameTick.timezone = 'America/Los_Angeles'
            sameTick.enableTime = true
            await elementUpdated(sameTick)

            expect(formatDate(sameTick.selectedStart)).to.equal('2023-12-31')
            expect(sameTick.shadowRoot?.querySelector('terra-input')?.value).to.equal(
                '2023-12-31 18:00:00'
            )

            // 2. Staggered update: timezone changes while enableTime is false, then enableTime turns on
            const staggered: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    timezone="UTC"
                    start-date="2024-01-01T02:00:00.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(staggered)

            staggered.timezone = 'America/Los_Angeles'
            await elementUpdated(staggered)
            staggered.enableTime = true
            await elementUpdated(staggered)

            expect(formatDate(staggered.selectedStart)).to.equal('2023-12-31')
            expect(
                staggered.shadowRoot?.querySelector('terra-input')?.value
            ).to.equal('2023-12-31 18:00:00')
        })

        it('rejects start time after end time on the same day in split inputs', async () => {
            const el: TerraDatePicker = await fixture(html`
                <terra-date-picker
                    inline
                    range
                    split-inputs
                    enable-time
                    start-date="2024-03-20T09:00:00.000Z"
                    end-date="2024-03-20T12:00:00.000Z"
                ></terra-date-picker>
            `)
            await elementUpdated(el)

            const startInput = el.shadowRoot?.querySelectorAll('terra-input')[0]
            startInput!.value = '2024-03-20 15:00:00'
            startInput!.dispatchEvent(new Event('terra-blur'))
            await elementUpdated(el)

            expect(startInput!.validationMessage).to.contain(
                'Start time must be before end time'
            )
            expect(el.startHour).to.equal(9)
        })
    })
})
