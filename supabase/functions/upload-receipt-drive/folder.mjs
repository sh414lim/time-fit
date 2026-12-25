export function receiptDriveDestination(organizationId, organizationName, getEnv) {
  const isButterVilla = /버터\s*빌라|butter\s*villa/i.test(organizationName);
  const config = getEnv('GOOGLE_DRIVE_RECEIPT_ORG_FOLDERS');
  if (config) {
    try {
      const overrides = JSON.parse(config);
      if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error();
      if (Object.hasOwn(overrides, organizationId)) {
        const folderId = overrides[organizationId];
        if (typeof folderId !== 'string' || !/^[A-Za-z0-9_-]{10,200}$/.test(folderId)) throw new Error();
        return { folderId, isButterVilla };
      }
    } catch {
      throw new Error('google_drive_folder_config_invalid');
    }
  }
  const folderId = (isButterVilla ? getEnv('GOOGLE_DRIVE_BUTTER_VILLA_FOLDER_ID') : '') || getEnv('GOOGLE_DRIVE_FOLDER_ID') || '';
  return { folderId, isButterVilla };
}
