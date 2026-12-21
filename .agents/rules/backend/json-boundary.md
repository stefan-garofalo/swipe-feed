# backend.json-boundary

- **Authority:** code evidence in `src/lib/json.ts` and the managed lint policy (`anti-slop/no-runtime-typeof`, `no-unknown-parameters`, `no-unsafe-dictionary-type`).
- **Requirement:** untyped JSON enters as `Json` / `JsonRecord` (`readBody`, `parseJson`, Convex `v.any()` fields) and is decoded with the helpers in `src/lib/json.ts` (`isText`, `isNumber`, `record`, `field`, `text`, `optionalText`, `texts`, `finite`) before the code branches on it.
- **Activation:** reading a request body, an agent payload, a stored kv value, a request `payload`, or a third-party JSON response.
- **Verification:** `npm run lint` reports no anti-slop findings.
- **Exceptions:** none.
