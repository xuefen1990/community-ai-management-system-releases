'use strict';
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { FoundationDocumentService, documentRows } = require('./foundation-document-service');
const { FoundationAuthService } = require('./foundation-auth-service');
function registerFoundationFileProtocol({ protocol, net, store, authService }) {
  const auth = new FoundationAuthService({ authService });
  const files = new FoundationDocumentService({ store, authorize: request => auth.authorize(request) });
  protocol.handle('community-file', async request => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== 'document' || request.method !== 'GET') return new Response('Invalid request', { status: 400 });
      const id = url.searchParams.get('id'), reference = url.searchParams.get('path');
      const database=await store.read();
      let document = documentRows(database).find(record => id ? String(record.id) === id
        : reference && [record.file_path, record.fileObjectRelativePath].includes(reference));
      const remoteChild = await store.isRemoteChild?.() || false;
      if(!document && remoteChild && id){await auth.authorize({method:'GET',path:'/land-parcels'});const response=await store.requestPartyDutyBusiness({path:'/api/v3/land-parcels/attachments'});document=response.data?.items?.find(row=>String(row.id)===id);}
      if (!document) return new Response('Document not found', { status: 404 });
      try{await auth.authorize({method:'GET',path:'/documents'});}catch(error){if(error.code!=='FORBIDDEN')throw error;await auth.authorize({method:'GET',path:'/land-parcels'});if(!require('./foundation-domains').domainRows(database,'/land-parcels').some(parcel=>require('./foundation-land-service').linked(document,parcel)))throw error;}
      const file = remoteChild ? (document.fileObjectRelativePath || document.file_path || document.path) : await files.resolveFile(document);
      // Only passive preview formats run inside the renderer. Active HTML/SVG
      // and executables remain external files opened explicitly by the user.
      if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.pdf', '.docx', '.xlsx', '.mp4', '.mov', '.mp3', '.wav'].includes(path.extname(file).toLowerCase())) return new Response('Preview unavailable', { status: 415 });
      if (remoteChild) return store.fetchArchivedFile(document.id);
      return net.fetch(pathToFileURL(file).href);
    } catch (error) { return new Response(error.code === 'PRODUCT_AUTH_REQUIRED' ? 'Sign in required' : 'File unavailable', { status: error.code === 'PRODUCT_AUTH_REQUIRED' ? 403 : 404 }); }
  });
}
module.exports = { registerFoundationFileProtocol };
