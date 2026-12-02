import {createOfflineSnapshot,verifyOfflineSnapshot,restoreOfflineSnapshot,stageOfflineSnapshot} from './offline-snapshot.mjs';

try{
    const operation=process.argv[2];
    if(process.argv.length!==3 || !['create','verify','restore','stage'].includes(operation))throw new Error();
    const chunks=[];let length=0;
    for await(const chunk of process.stdin){
        length+=chunk.length;
        if(length>65536)throw new Error();
        chunks.push(chunk);
    }
    const configuration=JSON.parse(Buffer.concat(chunks));
    const method={create:createOfflineSnapshot,verify:verifyOfflineSnapshot,restore:restoreOfflineSnapshot,stage:stageOfflineSnapshot}[operation];
    const result=await method(configuration);
    console.log(JSON.stringify({checkpointId:result.checkpointId,...(result.sha256?{sha256:result.sha256,files:result.files}:{})}));
}catch{
    console.error('The offline checkpoint operation failed.');process.exitCode=1;
}
