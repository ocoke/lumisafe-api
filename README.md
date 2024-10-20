# Lumisafe Device API

```bash
deno task start
```

## API Referrence 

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
> | `200`         | `application/json`       | `{"code": 200, "message": "Device added", "data": { "deviceId": "<DEVICE ID>", "deviceKey": "<DEVICE KEY>", "token": "<JWT TOKEN>"}}`                                |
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