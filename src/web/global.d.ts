/// <reference types="tampermonkey" />

import type ElementPlus from 'element-plus'

declare global {
    const __DEV__: boolean

    interface Window {
        Vue: any
        ElementPlus: typeof ElementPlus
    }

    interface Element {
        __vue__?: any
        __data?: any
        /** 评论操作条组件（bili-comment-action-buttons-renderer）自带的点赞数 */
        __likeCount?: number
        href?: string
        src?: string
        title?: string
        placeholder?: string
        value?: string
        contentDocument?: Document
        style: CSSStyleDeclaration

        insertAdjacentElement(position: string, element: Element): Element

        remove(): void
    }

    interface ShadowRoot {
        style: CSSStyleDeclaration

        remove(): void

        insertAdjacentElement(position: string, element: Element): Element
    }

    interface EventTarget {
        textContent?: string
        value?: string
    }

    interface KeyboardEvent {
        keyCode?: number
    }

    type AnyRecord = Record<string, any>
}

export {}
