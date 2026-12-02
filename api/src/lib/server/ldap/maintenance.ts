import type { PrismaClient } from '#lib/server/generated/prisma/client.js';
import { getPrisma } from '#lib/server/prisma.js';
import { commonCredentialStore,commonCredentialStoreConfigured } from './credential-store-client.js';
import { recoverNextEmployeeCredentialOperation,type CredentialStore } from './credential-operations.js';
import { directoryStoreClient,type DirectoryStore } from './directory-client.js';
import { recoverNextServiceCredentialOperation } from './service-credentials.js';
import { processLdapSyncEvent } from './synchronization.js';

const MACHINE_REQUEST_BATCH_SIZE = 500;

export function purgeExpiredLdapMachineRequests(database: Pick<PrismaClient, '$executeRaw'>) {
	return database.$executeRaw`
		WITH expired AS (
			SELECT id FROM ldap_machine_requests
			WHERE expires_at <= CURRENT_TIMESTAMP - INTERVAL '60 seconds'
			ORDER BY expires_at
			LIMIT ${MACHINE_REQUEST_BATCH_SIZE}
			FOR UPDATE SKIP LOCKED
		)
		DELETE FROM ldap_machine_requests AS requests
		USING expired
		WHERE requests.id = expired.id
	`;
}

export async function runLdapMaintenancePass(database: PrismaClient,credentials: CredentialStore,directory: DirectoryStore,continueBatch=()=>true) {
	let recovered=0,synchronized=0;
	for (let count=0;count<4 && continueBatch();count++) {
		const recover=count%2===0?recoverNextEmployeeCredentialOperation:recoverNextServiceCredentialOperation;
		const alternate=count%2===0?recoverNextServiceCredentialOperation:recoverNextEmployeeCredentialOperation;
		let result=await recover(database,credentials);
		if (!result.processed && continueBatch())result=await alternate(database,credentials);
		if (!result.processed)break;
		recovered++;
		if (result.errorCode==='STORE_UNAVAILABLE')break;
	}
	for (let count=0;count<4 && continueBatch();count++) {
		const result=await processLdapSyncEvent(database,directory);
		if (!result.processed)break;
		synchronized++;
		if (result.errorCode==='DIRECTORY_UNAVAILABLE')break;
	}
	return {recovered,synchronized};
}

let started=false;
export function startLdapMaintenance() {
	if (started || !commonCredentialStoreConfigured())return;
	started=true;
	let stopped=false;
	let maintenanceTimer: ReturnType<typeof setTimeout> | undefined;
	let requestCleanupTimer: ReturnType<typeof setTimeout> | undefined;
	const stop = () => {
		stopped = true;
		clearTimeout(maintenanceTimer);
		clearTimeout(requestCleanupTimer);
	};
	process.once('SIGTERM',stop);process.once('SIGINT',stop);
	const run=async()=>{
		let delay=5000;
		try {
			const result=await runLdapMaintenancePass(getPrisma(),commonCredentialStore(),directoryStoreClient(),()=>!stopped);
			if(result.recovered===4 || result.synchronized===4)delay=25;
		}
		catch {console.warn('LDAP maintenance could not finish and will be retried.');}
		if (!stopped)maintenanceTimer=setTimeout(()=>void run(),delay).unref();
	};
	const cleanMachineRequests = async () => {
		let delay = 5000;
		try {
			const deleted = await purgeExpiredLdapMachineRequests(getPrisma());
			if (deleted === MACHINE_REQUEST_BATCH_SIZE) delay = 250;
		} catch {
			console.warn('LDAP machine request cleanup could not finish and will be retried.');
		}
		if (!stopped) requestCleanupTimer = setTimeout(() => void cleanMachineRequests(), delay).unref();
	};
	void run();
	void cleanMachineRequests();
}
