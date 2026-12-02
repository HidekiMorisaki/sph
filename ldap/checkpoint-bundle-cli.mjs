import {captureCheckpointBundle, stageCheckpointBundle} from './checkpoint-bundle.mjs';

try {
    const operation = process.argv[2];
    if (process.argv.length !== 3 || !['capture', 'stage'].includes(operation)) throw Error();
    let result;
    if (operation === 'capture') {
        const chunks = [];
        let length = 0;
        for await (const chunk of process.stdin) {
            length += chunk.length;
            if (length > 16384) throw Error();
            chunks.push(chunk);
        }
        result = await captureCheckpointBundle(JSON.parse(Buffer.concat(chunks)));
    } else {
        result = await stageCheckpointBundle();
    }
    console.log(JSON.stringify(result));
} catch {
    console.error('The SPH checkpoint bundle operation failed.');
    process.exitCode = 1;
}
