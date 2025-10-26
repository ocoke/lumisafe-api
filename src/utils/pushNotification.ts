// Push Notification

import {
  getMessaging,
} from "npm:firebase-admin/messaging";

const pushNotification = async(body: string, title: string, fcmTokens: string[]) => {
    console.log('Sending push notification to tokens: ' + fcmTokens);
    const response = await getMessaging().sendEachForMulticast({
        tokens: fcmTokens,
        notification: {
            title,
            body,
        },
    });
    const failedTokens: string[] = [];
    if (response.failureCount > 0) {
        response.responses.forEach((resp, idx) => {
            if (!resp.success) {
                failedTokens.push(fcmTokens[idx]);
            }
        });
    }
    console.log('List of tokens that caused failures: ' + failedTokens);
    return response;
}

export { pushNotification };