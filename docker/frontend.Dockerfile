FROM busybox:1.36
COPY frontend/dist/ /www/
USER nobody
EXPOSE 8080
CMD ["httpd", "-f", "-p", "8080", "-h", "/www"]
