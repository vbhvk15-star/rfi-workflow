\getenv app_password RODIC_DB_APP_PASSWORD
CREATE ROLE rodic_app LOGIN PASSWORD :'app_password';
