# Lumisafe Device API

```bash
deno task start
```

## API Referrence 

#### Registering a New Device

<details>
 <summary><code>POST</code> <code><b>/device</b></code> <code>(registering the device with the OTP code)</code></summary>

##### Parameters

> | name      |  type     | data type               | description                                                           |
> |-----------|-----------|-------------------------|-----------------------------------------------------------------------|
> | Name   |  required | `string`    | The name of the device  |
> | Type   |  required | `string`    | The type of the device  |
> | OTP Code   |  required | `string`    | The OTP Code that is already verified with an account  |


##### Responses

> | http code     | content-type                      | response                                                            |
> |---------------|-----------------------------------|---------------------------------------------------------------------|
> | `200`         | `application/json`       | `{ "code": 200, "message": "Device added", "data": { "deviceId": "<DEVICE ID>", "deviceKey": "<DEVICE KEY>", "token": "<JWT TOKEN>" } }`                                |
> | `400`         | `application/json`                | `{"code":"400","message":"Bad Request"}`                            |

</details>