const generateOTP = () => {
    const w = "ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890"
    let otp = ''
    for (let i = 0; i < 9; i++) {
        if (i == 4) {
            otp += '-'
        } else {
            otp += w[Math.floor(Math.random() * w.length)]
        }
    }
    return otp
}

export default generateOTP;