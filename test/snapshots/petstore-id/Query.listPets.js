import { util } from "@aws-appsync/utils";

const BASE_HEADERS = (ctx) => ({
	"Content-Type": "application/json",
	...(ctx.identity?.resolverContext?.userId === undefined || ctx.identity?.resolverContext?.userId === null ? {} : { "x-user-id": ctx.identity?.resolverContext?.userId }),
});

export function request(ctx) {
	return {
		method: "GET",
		resourcePath: `/pets${queryString(ctx)}`,
		params: { headers: BASE_HEADERS(ctx) },
	};
}

export function response(ctx) {
	return mapResponse(ctx);
}

function queryString(ctx) {
	const parts = [];
	append(parts, "status", ctx.args.status);
	return parts.length === 0 ? "" : `?${parts.join("&")}`;
}

function append(parts, name, value) {
	if (value === undefined || value === null) return;
	parts.push(`${name}=${util.urlEncode(`${value}`)}`);
}

function mapResponse(ctx) {
	const { statusCode, body } = ctx.result;
	const parsed = body ? JSON.parse(body) : null;
	if (statusCode >= 200 && statusCode < 300) return parsed;
	if (statusCode === 409) util.error(parsed?.message ?? body, "ConflictError", null, parsed);
	if (statusCode === 403) util.error(parsed?.message ?? body, "ForbiddenError", null, parsed);
	util.error(parsed?.message ?? body, `Http${statusCode}`, parsed, parsed);
}
