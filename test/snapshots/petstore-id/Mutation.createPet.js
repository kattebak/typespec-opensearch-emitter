import { util } from "@aws-appsync/utils";

const BASE_HEADERS = (ctx) => ({
	"Content-Type": "application/json",
	...(ctx.identity?.resolverContext?.userId === undefined || ctx.identity?.resolverContext?.userId === null ? {} : { "x-user-id": ctx.identity?.resolverContext?.userId }),
});

export function request(ctx) {
	return {
		method: "POST",
		resourcePath: "/pets",
		params: {
			headers: BASE_HEADERS(ctx),
			body: JSON.stringify(ctx.args.input),
		},
	};
}

export function response(ctx) {
	return mapResponse(ctx);
}

function mapResponse(ctx) {
	const { statusCode, body } = ctx.result;
	const parsed = body ? JSON.parse(body) : null;
	if (statusCode >= 200 && statusCode < 300) return parsed;
	if (statusCode === 409) util.error(parsed?.message ?? body, "ConflictError", null, parsed);
	if (statusCode === 403) util.error(parsed?.message ?? body, "ForbiddenError", null, parsed);
	util.error(parsed?.message ?? body, `Http${statusCode}`, parsed, parsed);
}
