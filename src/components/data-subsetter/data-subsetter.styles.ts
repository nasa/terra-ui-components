import { css } from 'lit'

export default css`
    :host {
        display: block;
    }

    terra-dialog {
        --terra-font-size-large: 16px;
        --width: 80%;
        --max-width: 1200px;
    }

    @media screen and (max-width: 1200px) {
        terra-dialog {
            --width: calc(100vw - 40px);
        }
    }

    :host * {
        box-sizing: border-box;
    }

    :host .container {
        background: var(--terra-data-subsetter-background-color);
        font-size: 16px;
        text-align: left;
        margin: 0 auto;
        padding: 20px;
    }

    .loading-collection {
        display: flex;
        align-items: center;
    }

    .loading-collection terra-loader {
        margin-right: 8px;
    }

    .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 30px;
        padding-bottom: 15px;
        border-bottom: 1px solid var(--terra-border-neutral-default, #e9ecef);
    }

    .header h1 {
        font-size: 16px;
        font-weight: 600;
        color: var(--terra-text-on-default, #555555) !important;
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .minimize-btn {
        background: none;
        border: none;
        font-size: 20px;
        color: var(--terra-color-carbon-60, #6c757d);
        cursor: pointer;
        padding: 5px;
        border-radius: 4px;
        transition: background-color 0.2s;
    }

    .minimize-btn:hover {
        background-color: var(--terra-color-bg-neutral-subtle, #f8f9fa);
    }

    .size-info {
        border: 1px solid transparent;
        border-radius: 6px;
        padding: 15px;
        margin-bottom: 25px;
    }

    .size-info.warning {
        background: var(--terra-color-bg-warning-subtle, #fed7be);
        border: 1px solid var(--terra-border-warning, #a24b14);
        color: var(--terra-text-on-warning, #856404);
    }

    .size-info.neutral {
        background: var(--terra-color-bg-neutral-subtle, #f8f9fa);
        border: 1px solid var(--terra-border-neutral-default, #b9b9bb);
        color: var(--terra-text-on-default, #666);
    }

    .size-info h2 {
        font-size: 16px;
        font-weight: 600;
        margin-bottom: 8px;
    }

    .size-stats {
        font-size: 14px;
        margin-bottom: 10px;
    }

    .section,
    .results-section {
        margin-bottom: 25px;
    }

    .results-title {
        font-size: 16px;
        font-weight: 600;
        margin-bottom: 15px;
        color: var(--terra-text-secondary);
    }

    .accordion-value {
        color: var(--terra-color-green-600, #28a745);
        font-weight: 500;
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .accordion-value.error {
        color: var(--terra-color-red-600, #dc3545);
    }

    .accordion-value::before {
        content: '✓';
        font-weight: bold;
    }

    .accordion-value.error::before {
        content: '✗';
    }

    .option-row {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-bottom: 15px;
    }

    .checkbox-option {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 14px;
    }

    .checkbox-option input[type='checkbox'] {
        width: 16px;
        height: 16px;
        accent-color: var(--terra-color-nasa-blue, #0066cc);
    }

    .reset-btn {
        background: var(--terra-color-bg-neutral-subtle, #f8f9fa);
        border: 1px solid var(--terra-border-neutral-default, #dee2e6);
        padding: 6px 12px;
        border-radius: 4px;
        font-size: 13px;
        color: var(--terra-text-secondary, #666);
        cursor: pointer;
        transition: all 0.2s;
    }

    .reset-btn:hover {
        background: var(--terra-color-bg-neutral, #e9ecef);
        border-color: var(--terra-border-neutral-hover, #adb5bd);
    }

    .footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 30px;
        padding-top: 20px;
        border-top: 1px solid var(--terra-border-neutral-default, #b9b9bb);
        position: relative;
        overflow: visible;
    }

    .btn {
        padding: 10px 20px;
        border-radius: 6px;
        font-size: 14px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.2s;
        border: 1px solid transparent;
        text-decoration: none;
        display: inline-block;
    }

    .btn-secondary {
        background: var(--terra-color-bg-neutral-subtle, #f8f9fa);
        color: var(--terra-text-secondary, #666);
        border-color: var(--terra-border-neutral-default, #dee2e6);
    }

    .btn-secondary:hover {
        background: var(--terra-color-bg-neutral, #e9ecef);
    }

    .btn-primary {
        background: var(--terra-color-nasa-blue, #0066cc);
        color: white;
    }

    .btn-primary:hover {
        background: var(--terra-color-nasa-blue-hover, #0056b3);
    }

    .btn-success {
        background: var(--terra-color-green-600, #28a745)   ;
        color: white;
        border-color: var(--terra-color-green-600, #28a745);
    }

    .btn-success:hover {
        background: var(--terra-color-green-700, #218838);
        border-color: var(--terra-color-green-800, #1e7e34);
    }

    .hidden {
        display: none;
    }

    .icon-scissors {
        width: 16px;
        height: 16px;
    }

    .icon-scissors {
        color: var(--terra-color-green-600, #28a745);
    }

    .progress-container {
        margin-bottom: 20px;
    }

    .progress-text,
    .job-info {
        font-size: 14px;
        color: var(--terra-text-secondary);
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .progress-text {
        margin-bottom: 8px;
    }

    .search-status {
        font-size: 14px;
        color: var(--terra-text-secondary);
        margin-bottom: 20px;
    }

    .spinner {
        width: 16px;
        height: 16px;
        border: 2px solid #e9ecef;
        border-top: 2px solid #0066cc;
        border-radius: 50%;
        animation: spin 1s linear infinite;
    }

    @keyframes spin {
        0% {
            transform: rotate(0deg);
        }
        100% {
            transform: rotate(360deg);
        }
    }

    .progress-bar {
        width: 100%;
        height: 8px;
        background-color: var(--terra-color-bg-neutral, #e9ecef);
        border-radius: 4px;
        overflow: hidden;
        margin-bottom: 10px;
    }

    .progress-fill {
        height: 100%;
        background-color: var(--terra-color-nasa-blue, #0066cc);
        border-radius: 4px;
        transition: width 0.3s ease;
        width: 28%;
    }

    .tabs {
        display: flex;
        border-bottom: 1px solid var(--terra-border-neutral-default, #dee2e6);
        margin-bottom: 20px;
    }

    .tab {
        padding: 12px 20px;
        background: none;
        border: none;
        font-size: 14px;
        font-weight: 500;
        color: var(--terra-text-secondary, #666);
        cursor: pointer;
        border-bottom: 2px solid transparent;
        transition: all 0.2s;
    }

    .tab.active {
        color: var(--terra-color-nasa-blue, #0066cc);
        border-bottom-color: var(--terra-color-nasa-blue, #0066cc);
        background: var(--terra-color-bg-neutral, #f8f9fa);
    }

    .tab:hover:not(.active) {
        color: var(--terra-text-tertiary, #495057);
        background: var(--terra-color-bg-neutral, #f8f9fa);
    }

    .tab-content {
        display: none;
    }

    .tab-content.active {
        display: block;
    }

    .file-list {
        list-style: none;
        padding: 0;
        max-height: 250px;
        overflow-y: auto;
        overflow-x: hidden;
        overscroll-behavior: contain;
        background: var(--terra-color-bg-neutral, #f8f9fa);
        border: 1px solid var(--terra-border-neutral-default, #dee2e6);
        border-radius: 6px;
        padding: 10px;
        margin-bottom: 10px;
    }

    .file-list-loader {
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 12px 0;
    }

    .file-list-loader terra-loader {
        height: 30px;
    }

    .file-item {
        margin-bottom: 8px;
    }

    .web-links-info {
        font-size: 0.85em;
        color: #666;
        margin-top: -6px;
        margin-bottom: 10px;
    }

    .file-link,
    .doc-link {
        color: #0066cc;
        text-decoration: none;
        font-size: 14px;
        display: block;
        width: fit-content;
        max-width: 100%;
        transition: all 0.2s;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .file-link {
        padding: 8px 0;
        border-radius: 4px;
    }

    .file-link:hover {
        text-decoration: underline;
        background: #f8f9fa;
        padding-left: 8px;
    }

    .doc-link {
        margin-bottom: 8px;
    }

    .doc-link:hover {
        text-decoration: underline;
    }

    .action-link {
        color: inherit;
        font-weight: 600;
        text-decoration: underline;
        cursor: pointer;
    }

    .action-link:hover {
        text-decoration: none;
    }

    .documentation-links {
        background: var(--terra-color-bg-neutral, #f8f9fa);
        border: 1px solid var(--terra-border-neutral-default, #dee2e6);
        border-radius: 6px;
        padding: 15px;
        margin-bottom: 20px;
    }

    .job-id {
        font-family: 'Courier New', monospace;
        background: var(--terra-color-bg-neutral, #f8f9fa);
        padding: 2px 6px;
        border-radius: 3px;
        border: 1px solid var(--terra-border-neutral-default, #dee2e6);
    }

    .status-complete {
        color: #28a745;
        font-weight: 500;
    }

    .status-running {
        color: #ffc107;
        font-weight: 500;
    }

    .status-paused {
        color: var(--terra-text-on-warning, #856404);
        font-weight: 500;
    }

    .file-count {
        font-weight: 500;
        color: #333;
    }

    .estimated-total {
        color: #666;
        font-size: 13px;
    }

    .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 30px;
        padding-bottom: 15px;
        border-bottom: 1px solid var(--terra-border-neutral-default, #e9ecef);
    }

    .header h1 {
        font-size: 16px;
        font-weight: 600;
        color: var(--terra-color-nasa-blue, #0066cc);
        display: flex;
        align-items: flex-start;
        gap: 8px;
    }

    .minimize-btn {
        background: none;
        border: none;
        font-size: 20px;
        color: var(--terra-text-tertiary, #6c757d);
        cursor: pointer;
        padding: 5px;
        border-radius: 4px;
        transition: background-color 0.2s;
    }

    .minimize-btn:hover {
        background-color: var(--terra-color-bg-neutral, #f8f9fa);
    }

    .section {
        margin-bottom: 25px;
    }

    .section-title {
        font-size: 16px;
        font-weight: 600;
        margin-bottom: 15px;
        color: var(--terra-text-primary);
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .section-description {
        font-size: 14px;
        color: var(--terra-text-secondary);
        margin-bottom: var(--terra-spacing-medium);
    }

    .help-icon,
    .info-icon {
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: var(--terra-color-bg-info-bold, #1c67e3);
        color: var(--terra-text-on-semantic, white);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        cursor: help;
    }

    .accordion-value {
        color: var(--terra-text-success, #28a745);
        font-weight: 500;
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .accordion-value.error {
        color: var(--terra-text-error, #dc3545);
    }

    .accordion-value::before {
        content: '✓';
        font-weight: bold;
    }

    .accordion-value.error::before {
        content: '✗';
    }

    .option-row {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-bottom: 15px;
    }

    .checkbox-option {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 14px;
    }

    .checkbox-option input[type='checkbox'] {
        width: 16px;
        height: 16px;
        accent-color: #0066cc;
    }

    .reset-btn {
        background: var(--terra-color-bg-neutral, #f8f9fa);
        border: 1px solid var(--terra-border-neutral-default, #dee2e6);
        padding: 6px 12px;
        border-radius: 4px;
        font-size: 13px;
        color: var(--terra-text-tertiary, #666);
        cursor: pointer;
        transition: all 0.2s;
    }

    .reset-btn:hover {
        background: var(--terra-color-bg-neutral-hover, #e9ecef);
        border-color: var(--terra-border-neutral-hover, #adb5bd);
    }

    .footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 30px;
        padding-top: 20px;
        border-top: 1px solid var(--terra-border-neutral-default, #b9b9bb);
        position: relative;
        overflow: visible;
    }

    .btn {
        padding: 10px 20px;
        border-radius: 6px;
        font-size: 14px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.2s;
        border: 1px solid transparent;
    }

    .btn-secondary {
        background: var(--terra-color-action-secondary-default, #f8f9fa);
        color: var(--terra-text-on-action-secondary, #d1d1d1);
        border-color: var(--terra-border-action-secondary-default, #f8f9fa);
    }

    .btn-secondary:hover {
        background: var(--terra-color-action-secondary-hover, #b9b9bb);
        border-color: var(--terra-border-action-secondary-hover, #b9b9bb);
    }

    .btn-primary {
        background: var(--terra-color-action-primary-default, #1c67e3);
        border-color: var(--terra-border-action-primary-default, #1c67e3);
        color: var(--terra-text-on-action-primary, white);
    }

    .btn-primary:hover {
        background: var(--terra-color-action-primary-hover, #1a58be);
        border-color: var(--terra-border-action-primary-hover, #1a58be);
    }

    .hidden {
        display: none;
    }

    .download-icon {
        width: 28px;
        height: 28px;
        margin-right: 5px;
        flex: none;
    }

    .show-collection-search-icon {
        color: var(--terra-text-default, #666);
        width: 22px;
        height: 22px;
        margin-left: 0.5em;
        flex: none;
    }

    .hide-collection-search-icon {
        color: var(--terra-text-default, #666);
        width: 22px;
        height: 22px;
    }

    .icon-scissors {
        width: 16px;
        height: 16px;
        color: var(--terra-text-success, #28a745);
    }

    /* Collection Search Styles */
    .search-tabs-mini {
        display: flex;
        border-bottom: 1px solid var(--terra-border-neutral-default, #dee2e6);
        margin-bottom: 15px;
    }

    .search-tab-mini {
        background: none;
        border: none;
        padding: 8px 16px;
        font-size: 13px;
        font-weight: 500;
        color: var(--terra-text-tertiary, #666);
        cursor: pointer;
        border-bottom: 2px solid transparent;
        transition: all 0.2s;
    }

    .search-tab-mini.active {
        color: var(--terra-text-primary, #0066cc);
        border-bottom-color: var(--terra-border-action-primary-default, #0066cc);
        background: var(--terra-color-bg-neutral, #f8f9fa);
    }

    .search-tab-mini:hover:not(.active) {
        color: var(--terra-text-secondary, #495057);
        background: var(--terra-color-bg-neutral-hover, #f8f9fa);
    }

    .search-container-mini {
        display: flex;
        align-items: flex-start;
        gap: 0;
        margin-bottom: 15px;
        border-radius: 4px;
        overflow: hidden;
        border: 1px solid var(--terra-border-neutral-default, #dee2e6);
    }

    .search-input-mini {
        flex: 1;
    }

    .search-icon-mini {
        width: 14px;
        height: 14px;
    }

    .quick-links-mini {
        display: flex;
        gap: 16px;
        margin-bottom: 20px;
        flex-wrap: wrap;
    }

    .quick-link-mini {
        color: #0066cc;
        text-decoration: none;
        font-size: 13px;
        font-weight: 500;
        transition: all 0.2s;
    }

    .quick-link-mini:hover {
        text-decoration: underline;
    }

    .search-results-section {
        /* border-top: 1px solid var(--terra-border-neutral-default, #b9b9bb);
        padding-top: 15px;*/
        margin-top: 0.5em;
    }

    .results-header-mini {
        margin-bottom: 15px;
    }

    .results-count-mini {
        font-size: 14px;
        color: #666;
        font-weight: 500;
    }

    .results-container-mini {
        max-height: 320px;
        overflow-y: auto;
        border-top: 2px solid var(--terra-color-neutral-200, #dee2e6);
        border-bottom: 5px inset var(--terra-color-neutral-400, #f8f9fa);
    }

    .result-item-mini {
        padding: 12px;
        border: 1px solid var(--terra-border-bg-neutral-default, #dee2e6); 
        border-radius: 4px;
        margin-bottom: 8px;
        background: white;
        transition: all 0.2s;
        cursor: pointer;
    }

    .result-item-mini:hover {
        border-color: var(--terra-border-action-primary-hover, #0066cc);
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.1);
    }

    .result-item-mini.selected {
        border-color: var(--terra-border-action-primary-default, #0066cc);
        background: var(--terra-color-bg-action-primary-default, #f0f8ff);
    }

    .result-title-mini {
        font-size: 1rem;
        font-weight: 600;
        color: #333;
        margin-bottom: 4px;
    }

    .result-id-mini {
        font-size: 0.875rem;
        color: var(--terra-text-primary, #666);
        font-family: 'Courier New', monospace;
        background: var(--terra-color-bg-neutral, #f8f9fa);
        padding: 0.15rem 0.5rem;
        border-radius: 2px;
        display: inline-block;
        margin-bottom: 6px;
    }

    .result-description-mini {
        font-size: 0.875rem;
        color: var(--terra-text-tertiary, #666);
        line-height: 1.4;
        margin-bottom: 8px;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
    }

    .result-meta-mini {
        display: flex;
        gap: 12px;
        font-size: 0.8rem;
        color: var(--terra-text-secondary, #999);
        flex-wrap: wrap;
    }

    .tag-mini {
        background: var(--terra-color-bg-action-primary-default, #e3f2fd);
        color: var(--terra-text-primary, #1976d2);
        padding: 1px 6px;
        border-radius: 8px;
        font-size: 11px;
        font-weight: 500;
    }

    .loading-mini {
        text-align: center;
        padding: 20px;
        color: var(--terra-text-tertiary, #666);
        font-size: 14px;
    }

    .spinner-mini {
        width: 20px;
        height: 20px;
        border: 2px solid var(--terra-border-neutral-default, #e9ecef);
        border-top: 2px solid var(--terra-border-action-primary-default, #0066cc);
        border-radius: 50%;
        animation: spin 1s linear infinite;
        margin: 0 auto 10px;
    }

    .no-results-mini {
        text-align: center;
        padding: 20px;
        color: var(--terra-text-tertiary, #666);
        font-size: 14px;
    }

    /* Download Options Styles */
    .download-dropdown {
        position: relative;
        display: inline-block;
        z-index: 10000;
    }

    .download-btn {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 16px;
        background: var(--terra-color-bg-action-primary-default, #0066cc);
        color: var(--terra-text-on-action-primary, white);
        border: none;
        border-radius: 6px;
        font-size: 14px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.2s;
    }

    .download-btn:hover {
        background: var(--terra-color-bg-action-primary-hover, #0056b3);
    }

    .download-icon-small {
        width: 16px;
        height: 16px;
    }

    .dropdown-arrow {
        width: 16px;
        height: 16px;
        transition: transform 0.2s;
    }

    .download-menu {
        position: absolute;
        top: 100%;
        left: 0;
        right: 0;
        background: var(--terra-color-bg-neutral, #ffffff);
        border: 1px solid var(--terra-border-neutral-default, #dee2e6);
        border-radius: 6px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
        z-index: 9999;
        opacity: 0;
        visibility: hidden;
        transform: translateY(-10px);
        transition: all 0.2s;
        margin-top: 4px;
        min-width: 200px;
    }

    .download-menu.open {
        opacity: 1;
        visibility: visible;
        transform: translateY(0);
    }

    .download-dropdown.open .dropdown-arrow {
        transform: rotate(180deg);
    }

    .download-option {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 12px 16px;
        background: none;
        border: none;
        text-align: left;
        font-size: 14px;
        color: #333;
        cursor: pointer;
        transition: background-color 0.2s;
    }

    .download-option:hover {
        background: var(--terra-color-bg-neutral-hover, #f8f9fa);
    }

    .download-option:first-child {
        border-radius: 6px 6px 0 0;
    }

    .download-option:last-child {
        border-radius: 0 0 6px 6px;
    }

    .file-icon {
        width: 16px;
        height: 16px;
        color: var(--terra-text-tertiary, #666);
    }

    /* Mode Selection Styles */
    .mode-selection {
        margin-bottom: 20px;
    }

    .mode-options {
        display: flex;
        gap: 16px;
        flex-wrap: wrap;
    }

    .mode-option {
        flex: 1;
        min-width: 280px;
        display: flex;
        align-items: flex-start;
        gap: 12px;
        padding: 16px;
        border: 1px solid var(--terra-border-neutral-default, #b9b9bb);
        border-radius: 8px;
        cursor: pointer;
        transition: all 0.2s;
        background: var(--terra-color-bg-surface-neutral-primary, #ffffff);
        position: relative;
    }

    .mode-option:hover {
        border-color: var(--terra-border-brand-selected-hover, #0066cc);
        box-shadow: 0 2px 8px rgba(0, 102, 204, 0.1);
    }

    .mode-option.selected {
        border-color: var(--terra-border-brand-selected-active, #0066cc);
        background: var(--terra-color-blue-50, #b4cee5);
        box-shadow: 0 2px 8px rgba(0, 102, 204, 0.15);
    }

    .mode-option input[type='radio'] {
        position: absolute;
        opacity: 0;
    }

    .mode-content {
        flex: 1;
        line-height: 1.5;
    }

    .mode-title {
        font-size: 16px;
        font-weight: 600;
        color: var(--terra-text-primary, #f6f6f6);
        margin-bottom: 6px;
    }

    .mode-description {
        font-size: 14px;
        color: var(--terra-text-secondary, #e3e3e3);
        line-height: 1.4;
    }

    .mode-option.selected .mode-title {
        color: var(--terra-border-brand-selected-active);
    }

    .mode-option.selected .mode-description {
        font-size: 14px;
        color: var(--terra-text-secondary, #e3e3e3);
        line-height: 1.4;
    }

    @media (max-width: 768px) {
        .mode-options {
            flex-direction: column;
        }

        .mode-option {
            min-width: auto;
        }
    }

    .dimension-slider {
        padding: 0 30px;
    }
`
