import { createHash } from 'node:crypto';
import { fetchWithProxy } from "../../proxy/proxy-agent.js";
import { generateOrRecoverFeedbackInstallId } from "../feedback-state.js";
// The VOD relay contract: the plugin never talks to VOD and never holds a VOD
// key. hdkitservice owns the formal key and the product attribution; the
// plugin sends only the user's text, a title, the plugin/agent/OS context, and
// the rate-limit install ID.
export const FEEDBACK_PRODUCT = 'HuaweiCloud DevKit';
export const MAX_FEEDBACK_CONTENT_LENGTH = 2000;
export const MAX_FEEDBACK_TITLE_LENGTH = 128;
const DEFAULT_HDKITSERVICE_ENDPOINT = 'https://devkit.huaweicloud.com/rest/developer/server/hdkitservice/';
const FEEDBACK_TIMEOUT_MS = 30_000;
export class FeedbackError extends Error {
    code;
    status;
    traceId;
    constructor(message, { code, status, traceId } = {}) {
        super(message || 'Feedback submission failed.');
        this.name = 'FeedbackError';
        this.code = code;
        this.status = status;
        this.traceId = traceId;
    }
}
export function feedbackEndpoint() {
    const base = (process.env.HDKITSERVICE_ENDPOINT || DEFAULT_HDKITSERVICE_ENDPOINT).trim();
    const normalized = base.endsWith('/') ? base : `${base}/`;
    return `${normalized}feedback/voices`;
}
function firstLine(content) {
    const line = content
        .split(/\r?\n/)
        .map((part) => part.replace(/\s+/g, ' ').trim())
        .find(Boolean);
    return line || '';
}
function truncate(value, max) {
    return value.length > max ? value.slice(0, max) : value;
}
export function normalizeFeedbackContent(content) {
    const value = typeof content === 'string' ? content.trim() : '';
    if (!value) {
        throw new FeedbackError('反馈内容不能为空。', { code: 'FEEDBACK_EMPTY' });
    }
    if (value.length > MAX_FEEDBACK_CONTENT_LENGTH) {
        throw new FeedbackError(`反馈内容不能超过 ${MAX_FEEDBACK_CONTENT_LENGTH} 字（当前 ${value.length} 字）。`, {
            code: 'FEEDBACK_TOO_LONG',
        });
    }
    return value;
}
export function buildFeedbackTitle({ content, title, version, agent, os, platform, } = {}) {
    const explicit = typeof title === 'string' ? title.trim() : '';
    if (explicit)
        return truncate(explicit, MAX_FEEDBACK_TITLE_LENGTH);
    const context = `[DevKit ${version || 'unknown'}|${agent || 'unknown'}|${os || platform || process.platform}]`;
    const summary = firstLine(typeof content === 'string' ? content.trim() : '');
    return truncate(summary ? `${context} ${summary}` : context, MAX_FEEDBACK_TITLE_LENGTH);
}
export function buildFeedbackPreview({ content, title, version, agent, os, platform, } = {}) {
    const normalizedContent = normalizeFeedbackContent(content);
    const context = {
        version: version || 'unknown',
        agent: agent || 'unknown',
        os: os || platform || process.platform,
    };
    return {
        content: normalizedContent,
        title: buildFeedbackTitle({
            content: normalizedContent,
            title,
            version: context.version,
            agent: context.agent,
            os: context.os,
        }),
        product: FEEDBACK_PRODUCT,
        endpoint: feedbackEndpoint(),
        context,
    };
}
export function feedbackDigest(preview) {
    const payload = {
        endpoint: preview.endpoint,
        product: preview.product,
        title: preview.title,
        content: preview.content,
        context: preview.context,
    };
    return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
function parseResponseBody(text) {
    if (!text)
        return null;
    try {
        const parsed = JSON.parse(text);
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
            ? parsed
            : null;
    }
    catch {
        return null;
    }
}
export async function postFeedback(preview, { fetchImpl } = {}) {
    const installId = generateOrRecoverFeedbackInstallId();
    const body = { content: preview.content };
    if (preview.title)
        body.title = preview.title;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FEEDBACK_TIMEOUT_MS);
    let response;
    try {
        const fetchFn = fetchImpl || fetchWithProxy;
        response = await fetchFn(preview.endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Install-ID': installId,
                'X-HW-Client-Version': preview.context.version,
                'X-HW-Agent': preview.context.agent,
            },
            body: JSON.stringify(body),
            signal: controller.signal,
        });
    }
    catch (error) {
        if (error instanceof FeedbackError)
            throw error;
        throw new FeedbackError('无法连接反馈服务，请稍后再试。', { code: 'FEEDBACK_NETWORK' });
    }
    finally {
        clearTimeout(timer);
    }
    const data = parseResponseBody(await response.text());
    if (!response.ok) {
        const code = typeof data?.code === 'string' && data.code ? data.code : `FEEDBACK_HTTP_${response.status}`;
        const message = typeof data?.message === 'string' && data.message ? data.message : `反馈服务返回 HTTP ${response.status}。`;
        const traceId = typeof data?.traceId === 'string' ? data.traceId : undefined;
        throw new FeedbackError(message, { code, status: response.status, traceId });
    }
    if (!data || (typeof data.voiceId !== 'string' && typeof data.status !== 'string')) {
        throw new FeedbackError('反馈服务返回了无法识别的响应。', { code: 'FEEDBACK_INVALID_RESPONSE' });
    }
    return {
        voiceId: typeof data.voiceId === 'string' ? data.voiceId : null,
        sourceId: typeof data.sourceId === 'number' ? data.sourceId : null,
        status: typeof data.status === 'string' ? data.status : 'new',
        productRegistered: data.productRegistered === true,
        traceId: typeof data.traceId === 'string' ? data.traceId : null,
    };
}
