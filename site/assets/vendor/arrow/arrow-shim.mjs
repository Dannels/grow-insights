// apache-arrow 17 ships a single-file UMD build (Arrow.es2015.min.js, loaded as a classic script before the modules).
// DuckDB-WASM imports "apache-arrow" as a module; the import map points it here, and this re-exports what it uses.
const A = globalThis.Arrow;
if (!A) throw new Error("Arrow library failed to load");
export const { RecordBatchReader, Table, Type, tableToIPC, tableFromIPC, Vector, Schema, Field } = A;
export default A;
