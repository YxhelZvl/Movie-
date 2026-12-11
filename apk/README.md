# Abrir con — app puente para Kino (código fuente)

Código fuente de la app puente **Abrir con** para Kino. Su única función es recibir una URL de video desde Kino y abrir el selector de reproductores de Android. No reproduce ni descarga el video por su cuenta.

Este repositorio se publica para poder **auditar** la app que se distribuye como APK.

## Qué hace

1. Kino llama al servicio de resolución externa con una URL.
2. La app valida que sea `http`, `https`, `content` o `file`.
3. Lanza el selector nativo de Android (`ACTION_VIEW` + `createChooser`) con el tipo `video/*`.
4. Responde a Kino con `onError("cancelled")`, porque Kino no tiene una forma de decir "lo abrió otra app". Así Kino no intenta reproducir el video.

## Permisos y superficie

- **No declara ningún permiso** (`uses-permission`). No usa internet, almacenamiento, cámara, ubicación ni analytics.
- Solo declara `<queries>` para poder consultar reproductores que abren `video/*`, `audio/*` y `application/*`.
- Expone un único servicio: `com.yxhelzvl.kinoopenwithbridge.OpenWithResolverService`, con la acción `com.arkiv.player.action.RESOLVE_EXTERNAL` y el protocolo `open-with`.
- Tiene una actividad visible en el lanzador (`Abrir con`) para poder desinstalarla fácilmente.
- No envía datos a ningún servidor. La URL se pasa directamente al reproductor que elija el usuario.

## Estructura

```
app/src/main/java/com/yxhelzvl/kinoopenwithbridge/
  OpenWithResolverService.kt   # lógica de la app puente
  MainActivity.kt              # pantalla mínima / presencia en el lanzador
  ui/theme/                    # tema de Compose
app/src/main/aidl/             # contrato IExternalResolver de Kino
app/src/main/AndroidManifest.xml
```

## Compilar

Requisitos:

- JDK 25 (Gradle lo resuelve con el toolchain configurado).
- Android SDK con compileSdk 37.
- Gradle 9.6 (incluido en el wrapper).

```sh
export ANDROID_HOME=/ruta/a/Android/Sdk
./gradlew assembleDebug
```

El APK queda en `app/build/outputs/apk/debug/`.

## Sobre la firma

El APK distribuido está firmado con la **clave debug** de Android, no con una clave de release. Por eso, si lo compilas tú mismo, el archivo tendrá otra firma y otro hash, aunque el código sea el mismo. Para auditar, compara el código y el comportamiento, no el hash del APK recompilado.

## Verificar el APK distribuido

El APK publicado aparte (`AbrirCon-1.0.apk`) tiene este SHA-256:

```
d4493fafbf48f46858bf18c4824c2ad510d5cb9028a7613200681296a0d82d5c  AbrirCon-1.0.apk
```

Puedes revisar el APK con herramientas como `apktool`, `jadx` o `aapt2 dump badging`, y compararlo con este código.
