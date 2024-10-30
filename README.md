# Lumisafe Device API

```bash
deno task start
```

## API Referrence 

> [!NOTE]
> For all API routes that start with `/auth`, a JWT token is required to access.
> Request `/token` with the device id and the device key to get the token.

#### Registering a New Device

<details>
 <summary><code>GET</code> <code><b>/device/otp</b></code> <code>(requesting an OTP)</code></summary>

##### Parameters

> | name      |  type     | data type               | description                                                           |
> |-----------|-----------|-------------------------|-----------------------------------------------------------------------|
> | `auth`   |  required | `string`    | The HEX SHA256 value of the auth key  |
> | `timestamp`   |  required | `number`    | The timestamp (ms) of the request  |
> | `deviceId`  |  required | `string`    | The Device ID in UUID v4 format  |


##### Responses

> | http code     | content-type                      | response                                                            |
> |---------------|-----------------------------------|---------------------------------------------------------------------|
> | `200`         | `application/json`       | `{"code": 200, "message": "OTP generated", "data": { "deviceId": "<DEVICE ID>", "auth": "<AUTH KEY>", "otp": "<OTP Code>"}}`                                |
> | `400`         | `application/json`                | `{"code":"400", "message":"Bad Request"}`                            |

</details>

<details>
 <summary><code>POST</code> <code><b>/device</b></code> <code>(registering the device with the OTP code)</code></summary>

##### Parameters

> | name      |  type     | data type               | description                                                           |
> |-----------|-----------|-------------------------|-----------------------------------------------------------------------|
> | `name`   |  required | `string`    | The name of the device  |
> | `type`   |  required | `string`    | The type of the device  |
> | `otp`   |  required | `string`    | The OTP Code that is already verified with an account  |


##### Responses

> | http code     | content-type                      | response                                                            |
> |---------------|-----------------------------------|---------------------------------------------------------------------|
> | `200`         | `application/json`       | `{"code": 200, "message": "Device added", "data": { "deviceId": "<DEVICE ID>", "deviceKey": "<DEVICE KEY>", "token": "<JWT TOKEN>"}}`                                |
> | `400`         | `application/json`                | `{"code":"400", "message":"Bad Request"}`                            |

</details>

#### Pushing Notifications

<details>
 <summary><code>POST</code> <code><b>/auth/push/all</b></code> <code>(pushing a notification to all users that subscribe to the device)</code></summary>

##### Parameters

TODO.

##### Responses

TODO.

</details>

<details>
 <summary><code>POST</code> <code><b>/auth/push/owner</b></code> <code>(pushing a notification to the owner of the device)</code></summary>

##### Parameters

TODO.

##### Responses

TODO.

</details>


#### Update JWT Token with Device ID and Device Key

<details>
 <summary><code>GET</code> <code><b>/token</b></code> <code>(updating the JWT Token)</code></summary>

##### Parameters

> | name      |  type     | data type               | description                                                      |
> |-----------|-----------|-------------------------|-----------------------------------------------------------------------|
> | `deviceId`   |  required | `string`    | The device ID  |
> | `deviceKey`   |  required | `string`    | The device key  |

##### Responses

> | http code     | content-type                      | response                                                            |
> |---------------|-----------------------------------|---------------------------------------------------------------------|
> | `200`         | `application/json`       | `{"code": 200, "message": "Token created", "data": { "token": "<JWT TOKEN>"}}`                                |
> | `400`         | `application/json`       | `{"code": 400, "message": "Bad Request", "data": {}}`                                |

</details>


#### Update JWT Token with existing valid token

<details>
 <summary><code>GET</code> <code><b>/auth/token</b></code> <code>(updating the JWT Token with existing valid token)</code></summary>

##### Parameters

> Provide the existing valid token in the `Authorization` header with the `Bearer` prefix.

##### Responses

> | http code     | content-type                      | response                                                            |
> |---------------|-----------------------------------|---------------------------------------------------------------------|
> | `200`         | `application/json`       | `{"code": 200, "message": "Token created", "data": { "token": "<JWT TOKEN>"}}`                                |
> | `400`         | `application/json`       | `{"code": 400, "message": "Bad Request", "data": {}}`                                |

</details>

