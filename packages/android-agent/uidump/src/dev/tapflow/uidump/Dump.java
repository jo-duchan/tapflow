package dev.tapflow.uidump;

import android.graphics.Rect;
import android.util.Xml;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.StringWriter;
import java.io.Writer;
import org.xmlpull.v1.XmlSerializer;

/**
 * The XML `uiautomator dump` writes, without the attributes nothing here reads: `NAF`, and the `hint` and
 * `drawing-order` newer versions add (seen on Android 16). The platform's own dumper
 * (`AccessibilityNodeInfoDumper`) works `NAF` out by walking a node's children again and throws on one that has gone in
 * between: on a kept connection the Settings app failed that way 4 times of 4 (measured, Android 14), and each fell
 * back to a one-shot dump. The rest is the same (33 screens compared on Android
 * 9, 14 and 16), but for Android 9 bounds, which `uiautomator dump` cuts at the navigation bar: this is given the whole
 * screen, as the platform's dumper was here before.
 */
final class Dump {
  private Dump() {}

  static void write(AccessibilityNodeInfo root, File out, int rotation, int width, int height) throws IOException {
    XmlSerializer xml = Xml.newSerializer();
    StringWriter text = new StringWriter();
    xml.setOutput(text);
    xml.startDocument("UTF-8", true);
    xml.startTag("", "hierarchy");
    xml.attribute("", "rotation", Integer.toString(rotation));
    node(root, xml, 0, width, height);
    xml.endTag("", "hierarchy");
    xml.endDocument();
    try (Writer file = new OutputStreamWriter(new FileOutputStream(out), "UTF-8")) {
      file.write(text.toString());
    }
  }

  private static void node(AccessibilityNodeInfo n, XmlSerializer xml, int index, int width, int height) throws IOException {
    xml.startTag("", "node");
    xml.attribute("", "index", Integer.toString(index));
    xml.attribute("", "text", printable(n.getText()));
    xml.attribute("", "resource-id", printable(n.getViewIdResourceName()));
    xml.attribute("", "class", printable(n.getClassName()));
    xml.attribute("", "package", printable(n.getPackageName()));
    xml.attribute("", "content-desc", printable(n.getContentDescription()));
    flag(xml, "checkable", n.isCheckable());
    flag(xml, "checked", n.isChecked());
    flag(xml, "clickable", n.isClickable());
    flag(xml, "enabled", n.isEnabled());
    flag(xml, "focusable", n.isFocusable());
    flag(xml, "focused", n.isFocused());
    flag(xml, "scrollable", n.isScrollable());
    flag(xml, "long-clickable", n.isLongClickable());
    flag(xml, "password", n.isPassword());
    flag(xml, "selected", n.isSelected());
    Rect bounds = new Rect();
    n.getBoundsInScreen(bounds);
    if (!bounds.intersect(new Rect(0, 0, width, height))) bounds = new Rect();
    xml.attribute("", "bounds", bounds.toShortString());
    for (int i = 0, count = n.getChildCount(); i < count; i++) {
      AccessibilityNodeInfo child = n.getChild(i);
      // Gone since the count was read, or not on screen: left out, its siblings keep their index, as the platform's does.
      if (child != null && child.isVisibleToUser()) node(child, xml, i, width, height);
    }
    xml.endTag("", "node");
  }

  private static void flag(XmlSerializer xml, String name, boolean value) throws IOException {
    xml.attribute("", name, Boolean.toString(value));
  }

  /** Characters XML cannot carry become a dot, as in the platform's dumper, and half of a surrogate pair too: text cut
   *  inside an emoji has one, and the serializer throws on it. */
  private static String printable(CharSequence text) {
    if (text == null) return "";
    StringBuilder out = new StringBuilder();
    for (int i = 0; i < text.length(); i++) {
      char c = text.charAt(i);
      if (i + 1 < text.length() && Character.isSurrogatePair(c, text.charAt(i + 1))) {
        out.append(c).append(text.charAt(++i));
        continue;
      }
      boolean refused = c <= 0x8 || c == 0xB || c == 0xC || (c >= 0xE && c <= 0x1F) || (c >= 0x7F && c <= 0x84)
          || (c >= 0x86 && c <= 0x9F) || (c >= 0xFDD0 && c <= 0xFDDF) || c >= 0xFFFE || Character.isSurrogate(c);
      out.append(refused ? '.' : c);
    }
    return out.toString();
  }
}
