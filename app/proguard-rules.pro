# kotlinx.serialization and Compose ship their own R8 rules.
# Keep stack traces readable in crash reports.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
