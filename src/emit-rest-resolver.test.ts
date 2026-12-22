import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DEFAULT_ERROR_MAP,
	emitRestResolver,
	type RestResolverOptions,
	restResolverFileName,
} from "./emit-rest-resolver.js";
import type { RestOperationShape } from "./rest-operations.js";

const getPet: RestOperationShape = {
	fieldName: "getPet",
	typeName: "Query",
	httpMethod: "GET",
	path: "/pets/{petId}",
	pathParams: [{ name: "petId" }],
	queryParams: [],
};

const createPet: RestOperationShape = {
	fieldName: "createPet",
	typeName: "Mutation",
	httpMethod: "POST",
	path: "/pets",
	pathParams: [],
	queryParams: [],
	bodyParamName: "input",
};

const listPets: RestOperationShape = {
	fieldName: "listPets",
	typeName: "Query",
	httpMethod: "GET",
	path: "/pets",
	pathParams: [],
	queryParams: [
		{ name: "status", optional: true, array: false, explode: true },
	],
};

const listPetsByStatuses: RestOperationShape = {
	...listPets,
	queryParams: [
		{ name: "continuationToken", optional: true, array: false, explode: true },
		{ name: "status", optional: true, array: true, explode: true },
	],
};

const listPetsByCsvStatuses: RestOperationShape = {
	...listPets,
	queryParams: [
		{ name: "status", optional: true, array: true, explode: false },
	],
};

describe("restResolverFileName", () => {
	it("names files <TypeName>.<fieldName>.js", () => {
		assert.equal(restResolverFileName(getPet), "Query.getPet.js");
		assert.equal(restResolverFileName(createPet), "Mutation.createPet.js");
	});
});

describe("emitRestResolver request rendering", () => {
	it("interpolates path params into resourcePath via util.urlEncode", () => {
		const { content } = emitRestResolver(getPet);
		assert.ok(content.includes('method: "GET"'));
		assert.ok(
			content.includes(
				"resourcePath: `/pets/${util.urlEncode(ctx.args.petId)}`",
			),
		);
	});

	it("interpolates multiple path params", () => {
		const { content } = emitRestResolver({
			...getPet,
			path: "/owners/{ownerId}/pets/{petId}",
			pathParams: [{ name: "ownerId" }, { name: "petId" }],
		});
		assert.ok(
			content.includes(
				"resourcePath: `/owners/${util.urlEncode(ctx.args.ownerId)}/pets/${util.urlEncode(ctx.args.petId)}`",
			),
		);
	});

	it("renders a plain string resourcePath when there are no path params", () => {
		const { content } = emitRestResolver(createPet);
		assert.ok(content.includes('resourcePath: "/pets"'));
	});

	it("serializes the body arg for mutations", () => {
		const { content } = emitRestResolver(createPet);
		assert.ok(content.includes('method: "POST"'));
		assert.ok(content.includes("body: JSON.stringify(ctx.args.input)"));
	});

	it("routes every query param through the resourcePath query string", () => {
		for (const op of [listPets, listPetsByStatuses, listPetsByCsvStatuses]) {
			const { content } = emitRestResolver(op);
			assert.ok(!content.includes("query: {"));
			assert.ok(content.includes("params: { headers: BASE_HEADERS(ctx) }"));
			assert.ok(content.includes("resourcePath: `/pets${queryString(ctx)}`"));
		}
	});

	it("joins a non-exploded array param into a single append call", () => {
		const { content } = emitRestResolver(listPetsByCsvStatuses);
		assert.ok(
			content.includes('append(parts, "status", ctx.args.status?.join(","))'),
		);
	});

	it("emits appendEach only for an exploded array param", () => {
		assert.ok(
			!emitRestResolver(listPets).content.includes("function appendEach"),
		);
		assert.ok(
			!emitRestResolver(listPetsByCsvStatuses).content.includes(
				"function appendEach",
			),
		);
		assert.ok(
			emitRestResolver(listPetsByStatuses).content.includes(
				"function appendEach",
			),
		);
	});

	it("appends the query string after interpolated path params", () => {
		const { content } = emitRestResolver({
			...listPetsByStatuses,
			path: "/owners/{ownerId}/pets",
			pathParams: [{ name: "ownerId" }],
		});
		assert.ok(
			content.includes(
				"resourcePath: `/owners/${util.urlEncode(ctx.args.ownerId)}/pets${queryString(ctx)}`",
			),
		);
	});

	it("omits the query string helper and body when neither is present", () => {
		const { content } = emitRestResolver(getPet);
		assert.ok(content.includes("params: { headers: BASE_HEADERS(ctx) }"));
		assert.ok(!content.includes("queryString(ctx)"));
		assert.ok(!content.includes("JSON.stringify"));
	});

	it("prepends resourcePathPrefix to path params template literal (issue #140)", () => {
		const { content } = emitRestResolver(getPet, {
			resourcePathPrefix: "/api/v1",
		});
		assert.ok(
			content.includes(
				"resourcePath: `/api/v1/pets/${util.urlEncode(ctx.args.petId)}`",
			),
		);
	});

	it("prepends resourcePathPrefix to plain string resourcePath (issue #140)", () => {
		const { content } = emitRestResolver(createPet, {
			resourcePathPrefix: "/api/v1",
		});
		assert.ok(content.includes('resourcePath: "/api/v1/pets"'));
	});

	it("leaves resourcePath unchanged when no prefix given (issue #140)", () => {
		const { content } = emitRestResolver(createPet);
		assert.ok(content.includes('resourcePath: "/pets"'));
	});
});

interface AppSyncUtil {
	urlEncode(value: string): string;
}

interface HttpRequest {
	method: string;
	resourcePath: string;
	params: { headers: Record<string, string> };
}

type RequestFactory = (
	util: AppSyncUtil,
	ctx: { args: Record<string, unknown>; stash: Record<string, unknown> },
) => HttpRequest;

function evaluateRequest(
	op: RestOperationShape,
	args: Record<string, unknown>,
	options?: RestResolverOptions,
	stash: Record<string, unknown> = {},
): HttpRequest {
	const { content } = emitRestResolver(op, options);
	const body = content
		.replace('import { util } from "@aws-appsync/utils";', "")
		.replaceAll("export function", "function");
	const factory = new Function(
		"util",
		"ctx",
		`${body}\nreturn request(ctx);`,
	) as RequestFactory;

	return factory(
		{ urlEncode: (value) => encodeURIComponent(value).replaceAll("%20", "+") },
		{ args, stash },
	);
}

function expectedPath(path: string, pairs: string[][]): string {
	const search = new URLSearchParams(pairs).toString();
	return search === "" ? path : `${path}?${search}`;
}

describe("emitRestResolver query string serialization", () => {
	it("percent-encodes a reserved character the way URLSearchParams does", () => {
		const { resourcePath } = evaluateRequest(listPetsByCsvStatuses, {
			status: ["Available", "Pending"],
		});
		assert.equal(
			resourcePath,
			expectedPath("/pets", [["status", "Available,Pending"]]),
		);
	});

	it("form-encodes a space as a plus", () => {
		const { resourcePath } = evaluateRequest(listPets, {
			status: "up for adoption",
		});
		assert.equal(
			resourcePath,
			expectedPath("/pets", [["status", "up for adoption"]]),
		);
	});

	it("keeps an empty value as a bare key", () => {
		const { resourcePath } = evaluateRequest(listPets, { status: "" });
		assert.equal(resourcePath, expectedPath("/pets", [["status", ""]]));
	});

	it("drops an absent key and emits no lone question mark", () => {
		const { resourcePath } = evaluateRequest(listPets, {});
		assert.equal(resourcePath, expectedPath("/pets", []));
	});

	it("repeats the key once per element of an exploded array", () => {
		const { resourcePath } = evaluateRequest(listPetsByStatuses, {
			status: ["Available", "Pending"],
		});
		assert.equal(
			resourcePath,
			expectedPath("/pets", [
				["status", "Available"],
				["status", "Pending"],
			]),
		);
	});

	it("encodes each element of a repeated key", () => {
		const { resourcePath } = evaluateRequest(listPetsByStatuses, {
			status: ["a/b", "c d"],
		});
		assert.equal(
			resourcePath,
			expectedPath("/pets", [
				["status", "a/b"],
				["status", "c d"],
			]),
		);
	});

	it("carries scalar params alongside the repeated key", () => {
		const { resourcePath } = evaluateRequest(listPetsByStatuses, {
			continuationToken: "abc",
			status: ["Sold"],
		});
		assert.equal(
			resourcePath,
			expectedPath("/pets", [
				["continuationToken", "abc"],
				["status", "Sold"],
			]),
		);
	});

	it("emits nothing for an empty array", () => {
		const { resourcePath } = evaluateRequest(listPetsByStatuses, {
			status: [],
		});
		assert.equal(resourcePath, expectedPath("/pets", []));
	});

	it("drops an unset optional scalar next to a set required one", () => {
		const { resourcePath } = evaluateRequest(
			{
				...listPets,
				queryParams: [
					{ name: "from", optional: false, array: false, explode: true },
					{ name: "status", optional: true, array: false, explode: true },
				],
			},
			{ from: "2026-10-01" },
		);
		assert.equal(resourcePath, expectedPath("/pets", [["from", "2026-10-01"]]));
	});

	it("sends a set optional scalar", () => {
		const { resourcePath } = evaluateRequest(listPets, { status: "Sold" });
		assert.equal(resourcePath, expectedPath("/pets", [["status", "Sold"]]));
	});
});

describe("emitRestResolver header injection", () => {
	it("defaults to Content-Type only", () => {
		const { content } = emitRestResolver(getPet);
		assert.ok(
			content.includes(
				'const BASE_HEADERS = (ctx) => ({\n\t"Content-Type": "application/json",\n});',
			),
		);
	});

	it("expands injectHeaders into BASE_HEADERS as dotted ctx paths", () => {
		const { content } = emitRestResolver(getPet, {
			injectHeaders: { "x-user-id": "identity.resolverContext.userId" },
		});
		assert.ok(
			content.includes('"x-user-id": ctx.identity.resolverContext.userId'),
		);
		assert.ok(content.includes('"Content-Type": "application/json",'));
	});

	it("sends an injected header when its ctx value is set", () => {
		const { params } = evaluateRequest(
			getPet,
			{ petId: "p1" },
			{ injectHeaders: { "x-actor-id": "stash.identityId" } },
			{ identityId: "identity-1" },
		);
		assert.deepEqual(params.headers, {
			"Content-Type": "application/json",
			"x-actor-id": "identity-1",
		});
	});

	it("leaves an injected header out when its ctx value is unset", () => {
		const { params } = evaluateRequest(
			getPet,
			{ petId: "p1" },
			{ injectHeaders: { "x-actor-id": "stash.identityId" } },
		);
		assert.deepEqual(params.headers, { "Content-Type": "application/json" });
	});

	it("rejects ctx paths that are not dotted identifiers", () => {
		assert.throws(
			() =>
				emitRestResolver(getPet, {
					injectHeaders: { "x-evil": "identity}); doEvil(" },
				}),
			/not a valid dotted ctx path/,
		);
	});
});

interface AppSyncError {
	message: string;
	errorType: string;
	data: unknown;
	errorInfo: unknown;
}

type ResponseFactory = (
	util: { error: (...args: unknown[]) => never },
	ctx: { result: { statusCode: number; body: string } },
) => unknown;

function evaluateResponse(
	op: RestOperationShape,
	result: { statusCode: number; body: string },
): AppSyncError {
	const { content } = emitRestResolver(op);
	const body = content
		.replace('import { util } from "@aws-appsync/utils";', "")
		.replaceAll("export function", "function");
	const factory = new Function(
		"util",
		"ctx",
		`${body}\nreturn response(ctx);`,
	) as ResponseFactory;
	const util = {
		error: (...args: unknown[]): never => {
			const [message, errorType, data, errorInfo] = args;
			throw { message, errorType, data, errorInfo };
		},
	};

	try {
		factory(util, { result });
	} catch (error) {
		return error as AppSyncError;
	}
	throw new Error("response did not call util.error");
}

describe("emitRestResolver error mapping", () => {
	it("maps 409/403 by default and falls through to Http<status>", () => {
		const { content } = emitRestResolver(getPet);
		assert.ok(
			content.includes(
				'if (statusCode === 409) util.error(parsed?.message ?? body, "ConflictError", null, parsed);',
			),
		);
		assert.ok(
			content.includes(
				'if (statusCode === 403) util.error(parsed?.message ?? body, "ForbiddenError", null, parsed);',
			),
		);
		assert.ok(
			content.includes(
				"util.error(parsed?.message ?? body, `Http${statusCode}`, parsed, parsed);",
			),
		);
	});

	it("returns the parsed body on 2xx", () => {
		const { content } = emitRestResolver(getPet);
		assert.ok(
			content.includes(
				"if (statusCode >= 200 && statusCode < 300) return parsed;",
			),
		);
	});

	it("merges rest.errorMap over the default per-status mapping", () => {
		const { content } = emitRestResolver(getPet, {
			errorMap: { "404": "NotFoundError", "409": "PetConflict" },
		});
		assert.ok(
			content.includes(
				'if (statusCode === 404) util.error(parsed?.message ?? body, "NotFoundError", null, parsed);',
			),
		);
		// Overridden status wins...
		assert.ok(
			content.includes(
				'if (statusCode === 409) util.error(parsed?.message ?? body, "PetConflict", null, parsed);',
			),
		);
		// ...while untouched defaults survive.
		assert.ok(content.includes('"ForbiddenError"'));
		assert.ok(!content.includes('"ConflictError"'));
	});

	it("passes the parsed body as errorInfo on a mapped status", () => {
		const errorBody = {
			message: "Invalid pet",
			fields: [{ name: "petId", reason: "unknown" }],
		};
		const error = evaluateResponse(getPet, {
			statusCode: 409,
			body: JSON.stringify(errorBody),
		});
		assert.deepEqual(error, {
			message: "Invalid pet",
			errorType: "ConflictError",
			data: null,
			errorInfo: errorBody,
		});
	});

	it("passes the parsed body as data and errorInfo on an unmapped status", () => {
		const errorBody = { message: "Teapot", detail: "short and stout" };
		const error = evaluateResponse(getPet, {
			statusCode: 418,
			body: JSON.stringify(errorBody),
		});
		assert.deepEqual(error, {
			message: "Teapot",
			errorType: "Http418",
			data: errorBody,
			errorInfo: errorBody,
		});
	});

	it("ships the documented default map", () => {
		assert.deepEqual(DEFAULT_ERROR_MAP, {
			"409": "ConflictError",
			"403": "ForbiddenError",
		});
	});
});

describe("emitRestResolver APPSYNC_JS validity", () => {
	it("uses no runtime feature the APPSYNC_JS runtime lacks", () => {
		const { content } = emitRestResolver(listPetsByStatuses);
		for (const unsupported of ["Array.isArray", "try", "while", "throw"]) {
			assert.ok(
				!content.includes(unsupported),
				`${unsupported} is not supported by APPSYNC_JS`,
			);
		}
	});

	it("emits no async/await and imports only @aws-appsync/utils", () => {
		for (const op of [
			getPet,
			createPet,
			listPets,
			listPetsByStatuses,
			listPetsByCsvStatuses,
		]) {
			const { content } = emitRestResolver(op);
			assert.ok(
				content.startsWith('import { util } from "@aws-appsync/utils";'),
			);
			assert.ok(!content.includes("async "));
			assert.ok(!content.includes("await "));
			assert.ok(content.includes("export function request(ctx) {"));
			assert.ok(content.includes("export function response(ctx) {"));
		}
	});
});
