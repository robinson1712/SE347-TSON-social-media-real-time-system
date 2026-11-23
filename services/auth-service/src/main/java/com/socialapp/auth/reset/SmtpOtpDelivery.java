package com.socialapp.auth.reset;
import com.socialapp.common.exception.ApiException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
@Component
public class SmtpOtpDelivery {
    private static final DateTimeFormatter EXPIRY = DateTimeFormatter.ofPattern("HH:mm:ss dd/MM/uuuu")
        .withZone(ZoneId.of("Asia/Ho_Chi_Minh"));
    private final ObjectProvider<JavaMailSender> sender;
    private final String host;
    private final String from;
    public SmtpOtpDelivery(ObjectProvider<JavaMailSender> sender,
            @Value("${spring.mail.host:}") String host,
            @Value("${security.password-reset.from:}") String from) {
        this.sender=sender; this.host=host; this.from=from;
    }
    public boolean ready() { return !host.isBlank() && !from.isBlank() && sender.getIfAvailable()!=null; }
    public void send(String email,String otp,Instant expiresAt) {
        if (!ready()) throw unavailable();
        var message=new SimpleMailMessage();
        message.setFrom(from); message.setTo(email);
        message.setSubject("Mã đặt lại mật khẩu VibeSocial");
        message.setText("Mã OTP: "+otp+"\nHết hạn lúc: "+EXPIRY.format(expiresAt)+" (giờ Việt Nam, UTC+7)\nKhông chia sẻ mã này với người khác.");
        try { sender.getObject().send(message); }
        catch (RuntimeException ex) { throw unavailable(); }
    }
    private ApiException unavailable() { return new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"Chưa gửi được email đặt lại mật khẩu, vui lòng thử lại sau"); }
}
