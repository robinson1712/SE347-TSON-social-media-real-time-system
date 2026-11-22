package com.socialapp.auth.service;
import com.socialapp.auth.reset.SmtpOtpDelivery;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Properties;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
class SmtpOtpDeliveryTest {
    @Test void sendsActualSmtpMessageToTheRequestedRecipient() throws Exception {
        try(var server=new ServerSocket(0,1,InetAddress.getLoopbackAddress())) {
            server.setSoTimeout(10000);
            var pool=Executors.newSingleThreadExecutor();
            try {
                var wire=pool.submit(()-> {
                    try(var socket=server.accept()) {
                        socket.setSoTimeout(10000);
                        var in=new BufferedReader(new InputStreamReader(socket.getInputStream(),StandardCharsets.UTF_8));
                        var out=new PrintWriter(socket.getOutputStream(),true,StandardCharsets.UTF_8);
                        var data=new StringBuilder();boolean body=false;
                        out.println("220 localhost fixture");
                        String line;
                        while((line=in.readLine())!=null) {
                            if(body) {if(line.equals(".")){body=false;out.println("250 accepted");}else data.append(line).append("\r\n");}
                            else if(line.startsWith("DATA")){out.println("354 send data");body=true;}
                            else if(line.startsWith("QUIT")){out.println("221 bye");break;}
                            else out.println("250 OK");
                        }
                        return data.toString();
                    }
                });
                var sender=new JavaMailSenderImpl();sender.setHost("127.0.0.1");sender.setPort(server.getLocalPort());sender.setDefaultEncoding("UTF-8");
                var beans=new DefaultListableBeanFactory();beans.registerSingleton("sender",sender);
                assertThat(beans.getBeanProvider(JavaMailSender.class).getObject()).isSameAs(sender);
                new SmtpOtpDelivery(beans.getBeanProvider(JavaMailSender.class),"127.0.0.1","reset@example.test")
                    .send("alice@example.test","123456",Instant.parse("2026-11-21T00:10:00Z"));
                var message=new jakarta.mail.internet.MimeMessage(jakarta.mail.Session.getInstance(new Properties()),
                    new ByteArrayInputStream(wire.get(10,TimeUnit.SECONDS).getBytes(StandardCharsets.UTF_8)));
                assertThat(message.getAllRecipients()[0].toString()).isEqualTo("alice@example.test");
                assertThat(message.getContent().toString()).contains("123456","07:10:00 21/11/2026", "giờ Việt Nam");
            } finally {pool.shutdownNow();}
        }
    }
}
