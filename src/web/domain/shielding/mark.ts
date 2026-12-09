/**
 * 自定义规则的「标记」渲染
 *
 * 标记与遮罩不同：它不隐藏内容，只在卡片/评论上加一个小角标，供用户自己筛选。
 * 因此不复用 overlay 的居中遮罩，而是单独创建一个轻量元素，全部内联样式，
 * 不参与 CSS 构建链（与 overlay.ts 保持一致）。
 */

export const MARK_CLASS = 'gz_custom_mark';
const COMMENT_MARK_CLASS = 'gz_custom_mark_comment';

const MARK_BASE_STYLE = [
    'box-sizing:border-box',
    'padding:1px 6px',
    'border-radius:4px',
    'background-color:rgba(64,158,255,0.92)',
    'color:#fff',
    'font-size:12px',
    'line-height:18px',
    'font-weight:500',
    'white-space:nowrap',
    'pointer-events:none',
    'user-select:none',
    'max-width:100%',
    'overflow:hidden',
    'text-overflow:ellipsis',
].join(';');

const VIDEO_MARK_STYLE = [
    'position:absolute',
    'top:6px',
    'right:6px',
    'z-index:11',
    'box-shadow:0 1px 4px rgba(0,0,0,0.25)',
].join(';');

const COMMENT_MARK_STYLE = [
    'display:inline-block',
    'margin-left:6px',
    'vertical-align:middle',
].join(';');

const findVideoMark = (el: HTMLElement): HTMLElement | null =>
    el.querySelector<HTMLElement>('.' + MARK_CLASS);

/**
 * 在视频卡片右上角打标记（幂等）
 *
 * 卡片实测为 position:static，绝对定位需要定位基准，故临时设为 relative；
 * 与遮罩相同，不改卡片尺寸，虚拟列表不会因标记而重排。
 */
export const applyVideoMark = (el: HTMLElement, label: string): void => {
    // 文案为空说明规则配置不完整，画一个空角标只会让人困惑
    if (label.trim() === '') return;
    const existing = findVideoMark(el);
    if (existing !== null) {
        if (existing.textContent !== label) existing.textContent = label;
        return;
    }
    if (getComputedStyle(el).position === 'static') {
        el.style.position = 'relative';
    }
    const mark = document.createElement('div');
    mark.className = MARK_CLASS;
    mark.style.cssText = MARK_BASE_STYLE + ';' + VIDEO_MARK_STYLE;
    mark.textContent = label;
    el.appendChild(mark);
};

/** 移除视频卡片标记；元素可能已被虚拟列表回收，取不到就静默返回 */
export const removeVideoMark = (el: HTMLElement | null | undefined): void => {
    if (el === null || el === undefined) return;
    findVideoMark(el)?.remove();
    // 卡片复用后旧标记可能残留在网格项外壳上，顺带清理
    const gridItem = el.closest<HTMLElement>('.grid-adaptive > *');
    if (gridItem !== null && gridItem !== el) {
        findVideoMark(gridItem)?.remove();
    }
};

interface CommentMarkHost {
    el?: HTMLElement;
    contentsEl?: Element;
}

/**
 * 评论标记挂在内容末尾而不是评论根节点
 *
 * 根节点 `el` 常是虚拟列表项，往里面 append 会破坏其内部布局；
 * 内容容器（新版在 shadowRoot 的 #contents）是稳定的内联上下文。
 */
const getCommentMarkHost = (commentsData: CommentMarkHost): ParentNode | null => {
    const {contentsEl, el} = commentsData;
    if (contentsEl !== undefined && contentsEl !== null) {
        return contentsEl;
    }
    if (el !== undefined && el !== null) {
        return el.shadowRoot ?? el;
    }
    return null;
};

export const applyCommentMark = (commentsData: CommentMarkHost, label: string): void => {
    if (label.trim() === '') return;
    const host = getCommentMarkHost(commentsData);
    if (host === null) return;
    const existing = host.querySelector<HTMLElement>('.' + COMMENT_MARK_CLASS);
    if (existing !== null) {
        if (existing.textContent !== label) existing.textContent = label;
        return;
    }
    const mark = document.createElement('span');
    mark.className = COMMENT_MARK_CLASS;
    mark.style.cssText = MARK_BASE_STYLE + ';' + COMMENT_MARK_STYLE;
    mark.textContent = label;
    host.appendChild(mark);
};

export const removeCommentMark = (commentsData: CommentMarkHost): void => {
    const host = getCommentMarkHost(commentsData);
    host?.querySelector('.' + COMMENT_MARK_CLASS)?.remove();
};

export default {
    MARK_CLASS,
    applyVideoMark,
    removeVideoMark,
    applyCommentMark,
    removeCommentMark,
};
