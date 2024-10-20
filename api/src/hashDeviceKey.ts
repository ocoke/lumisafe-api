import crypto from 'crypto';
const hashDeviceKey = (deviceKey: string) => {
    return crypto.createHash('sha256').update(deviceKey).digest('hex');
};
export default hashDeviceKey;
