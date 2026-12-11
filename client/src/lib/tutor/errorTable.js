// Known runtime/compile errors, in the order they are tried (specific before generic).
// Strings are shown to students: they explain and ask, they never give the fix.
// {name} is filled from `symbol(match)`. Regexes avoid nested quantifiers.
// noInput: override cause/question used when the program was given no stdin.

const Q1 = '[\\u2018\'`]'; // gcc prints curly quotes in UTF-8 locales, plain ones otherwise
const Q2 = '[\\u2019\']';
const q = (src) => new RegExp(src.replaceAll('<Q1>', Q1).replaceAll('<Q2>', Q2));
const lastWord = (s) => (String(s).match(/[\w$]+$/) || [''])[0];

export const ERROR_TABLE = [
  // ---- generic, but must win over language entries ----
  {
    id: 'timeout', langs: ['*'], test: /timed out \(\d+s limit\)/,
    kind: 'Your program ran out of time and was stopped.',
    cause: 'This usually means a loop that never ends, or a program waiting for input that never comes.',
    question: 'Look at your loops: what changes each time round, and when does the loop condition become false?',
  },

  // ---- Python ----
  {
    id: 'py-indentation', langs: ['python'], test: /IndentationError/,
    kind: 'Python found a line whose indentation does not fit with the lines around it.',
    cause: 'Usually a missing indent after a line ending in a colon, an extra indent, or lines in one block indented differently.',
    question: 'Which line starts a block, and do all the lines inside it start at the same column?',
  },
  {
    id: 'py-tab', langs: ['python'], test: /TabError/,
    kind: 'Python found tabs and spaces mixed in the indentation.',
    cause: 'One line is indented with a tab and another with spaces, which look the same but are not.',
    question: 'Do the lines in this block all use the same kind of indentation?',
  },
  {
    id: 'py-syntax', langs: ['python'], test: /SyntaxError/,
    kind: 'Python could not read this line because it breaks the rules of the language.',
    cause: 'Common reasons are a missing colon, bracket or quote, or a typo in a keyword. The real mistake can be on the line before.',
    question: 'Look at the line named and the one above it: is every bracket, quote and colon closed or in place?',
  },
  {
    id: 'py-unbound', langs: ['python'], test: /UnboundLocalError:[^\n]*?'([^']+)'/,
    symbol: (m) => m[1],
    kind: 'You used the variable "{name}" inside a function before it was given a value there.',
    cause: 'Assigning to a name inside a function makes it local to that function, even if a global of the same name exists.',
    question: 'Where is "{name}" first assigned in this function, and does that happen before this line runs?',
  },
  {
    id: 'py-name', langs: ['python'], test: /NameError: name '([^']+)' is not defined/,
    symbol: (m) => m[1],
    kind: 'Python does not know the name "{name}" at this point.',
    cause: 'It was never created, it is spelled differently elsewhere, or it is created later or in another scope.',
    question: 'Where do you create "{name}", and is it spelled exactly the same here?',
  },
  {
    id: 'py-type-operand', langs: ['python'], test: /TypeError: (?:unsupported operand type|can only concatenate|bad operand type|must be str, not)/,
    kind: 'You used an operator on two values whose types do not work together.',
    cause: 'A common case is mixing text and numbers, for example adding a string to an integer, often after reading input.',
    question: 'What type is each value on this line, and does your code convert them where it needs to?',
  },
  {
    id: 'py-type-notcallable', langs: ['python'], test: /TypeError: '(\w+)' object is not callable/,
    kind: 'You put parentheses after something that is not a function.',
    cause: 'A variable may share its name with a function you meant to call, or you used () where [] was intended.',
    question: 'Which name on this line is followed by parentheses, and what does that name hold right now?',
  },
  {
    id: 'py-type-args', langs: ['python'], test: /TypeError: [\w.<>]+\(\) (?:missing|takes|got)/,
    kind: 'A function was called with the wrong number of arguments.',
    cause: 'The call passes more or fewer values than the function definition asks for.',
    question: 'How many parameters does the function define, and how many values does this call give it?',
  },
  {
    id: 'py-type-subscript', langs: ['python'], test: /TypeError: '(\w+)' object is not subscriptable/,
    kind: 'You used [ ] on a value that cannot be indexed.',
    cause: 'The value is probably not the list, string or dictionary you expected, for example a number or None.',
    question: 'What is the value just before the [ ] on this line, and where did it come from?',
  },
  {
    id: 'py-type', langs: ['python'], test: /TypeError/,
    kind: 'A value has a type that this operation cannot work with.',
    cause: 'The code mixes up types, such as using a number where text is needed, or the other way round.',
    question: 'What is the type of each value involved on this line?',
  },
  {
    id: 'py-attr-none', langs: ['python'], test: /AttributeError: 'NoneType' object has no attribute '([^']+)'/,
    symbol: (m) => m[1],
    kind: 'You tried to use ".{name}" on None, which means "no value".',
    cause: 'Something that should have given you an object gave None. Functions without a return, or a failed search, do this.',
    question: 'Which value on this line is None, and what produced it?',
  },
  {
    id: 'py-attr', langs: ['python'], test: /AttributeError: [^\n]*?has no attribute '([^']+)'/,
    symbol: (m) => m[1],
    kind: 'The value you used does not have something called "{name}".',
    cause: 'The name may be misspelled, or the value is a different type than you expected.',
    question: 'What type is the value before ".{name}", and does that type really have it?',
  },
  {
    id: 'py-index', langs: ['python'], test: /IndexError/,
    kind: 'You asked for a position that is not in the list or string.',
    cause: 'The index is bigger than the last valid position, or the list is empty. Positions start at 0.',
    question: 'How long is the sequence here, and what index value does this line use?',
  },
  {
    id: 'py-key', langs: ['python'], test: /KeyError/,
    kind: 'You looked up a key that is not in the dictionary.',
    cause: 'The key was never added, or it differs slightly in spelling, case or type.',
    question: 'Which keys does the dictionary hold at this point, and how does the one you asked for compare?',
  },
  {
    id: 'py-value-int', langs: ['python'], test: /ValueError: invalid literal for int\(\)/,
    kind: 'Python could not turn some text into a whole number.',
    cause: 'The text contains something other than digits, such as spaces, letters, a decimal point or nothing at all.',
    question: 'What exact text reaches int() here, and does it look like a whole number?',
  },
  {
    id: 'py-value', langs: ['python'], test: /ValueError/,
    kind: 'A function got a value of the right type but one it cannot accept.',
    cause: 'For example, unpacking into the wrong number of names, or converting text that does not fit.',
    question: 'What value does this line receive, and what does the function expect?',
  },
  {
    id: 'py-zero', langs: ['python'], test: /ZeroDivisionError/,
    kind: 'You divided a number by zero.',
    cause: 'The value on the right of the division, or the modulo, was 0 when this line ran.',
    question: 'Which variable on this line could be zero when it runs, and how did it get that value?',
  },
  {
    id: 'py-recursion', langs: ['python'], test: /RecursionError/,
    kind: 'A function kept calling itself until Python gave up.',
    cause: 'The recursion has no base case that stops it, or each call fails to move closer to that base case.',
    question: 'What condition makes this function stop calling itself, and does every call get closer to it?',
  },
  {
    id: 'py-eof', langs: ['python'], test: /EOFError/,
    kind: 'The program asked for input, but there was no more input to read.',
    cause: 'input() was called more times than the number of lines provided.',
    question: 'How many times does your code call input(), and how many lines did you give it?',
    noInput: {
      cause: 'The program reads input but none was given.',
      question: 'Which line calls input()? Type what it should read into the Input (stdin) box under the code block.',
    },
  },
  {
    id: 'py-module', langs: ['python'], test: /ModuleNotFoundError: No module named '([\w.]+)'/,
    symbol: (m) => m[1],
    kind: 'Python cannot find a module called "{name}".',
    cause: 'The name may be misspelled, or the module is not available in this environment.',
    question: 'Is "{name}" spelled exactly like the module you meant, and is it a standard one?',
  },
  {
    id: 'py-file', langs: ['python'], test: /FileNotFoundError/,
    kind: 'The program tried to open a file that does not exist here.',
    cause: 'The path or name is wrong, or the file lives on your computer and not where the code runs.',
    question: 'What exact file name does your code open, and does a file with that name exist where the code runs?',
  },

  // ---- C / C++ ----
  {
    id: 'cpp-undeclared', langs: ['cpp', 'c'], test: q('error: <Q1>([^\\u2019\']+)<Q2> was not declared in this scope|error: use of undeclared identifier <Q1>([^\\u2019\']+)<Q2>'),
    symbol: (m) => m[1] || m[2],
    kind: 'The compiler does not know the name "{name}" at this point.',
    cause: 'It was not declared yet, it is spelled differently, a header is missing, or it was declared in another scope.',
    question: 'Where do you declare "{name}", and is that declaration visible and spelled the same on this line?',
  },
  {
    id: 'c-implicit', langs: ['c', 'cpp'], test: q('implicit declaration of function <Q1>([^\\u2019\']+)<Q2>'),
    symbol: (m) => m[1],
    kind: 'You called "{name}" before the compiler knew about it.',
    cause: 'The function is not declared above this call, or the header that provides it is not included.',
    question: 'Where is "{name}" declared or defined, and does that come before this call?',
  },
  {
    id: 'cpp-semicolon', langs: ['cpp', 'c'], test: q('error: expected <Q1>?;'),
    kind: 'The compiler expected a semicolon and did not find one.',
    cause: 'A statement is missing its ending semicolon. The error often points at the line after the missing one.',
    question: 'Check the line named and the one above it: does every statement end the way it should?',
  },
  {
    id: 'cpp-nomatch', langs: ['cpp', 'c'], test: q('no matching function for call to <Q1>?([\\w:]+)'),
    symbol: (m) => m[1].split('::').pop(),
    kind: 'No version of "{name}" accepts the arguments you gave it.',
    cause: 'The number of arguments or their types differ from what every version of the function expects.',
    question: 'What parameters does "{name}" declare, and what types and count does this call pass?',
  },
  {
    id: 'cpp-undefined-main', langs: ['cpp', 'c'], test: q('undefined reference to <Q1>?main\\b'),
    kind: 'The linker could not find a main function to start your program.',
    cause: 'Your program has no main, it is misspelled, or it is inside something else.',
    question: 'Is there a function named main at the top level of your file, spelled exactly like that?',
  },
  {
    id: 'cpp-undefined', langs: ['cpp', 'c'], test: q('undefined reference to <Q1>?([\\w:~]+)'),
    symbol: (m) => m[1].split('::').pop(),
    kind: 'The linker found a use of "{name}" but no definition for it.',
    cause: 'The function was declared but never written, or its signature differs from the declaration.',
    question: 'Where is "{name}" actually defined, and does that definition match its declaration exactly?',
  },
  {
    id: 'cpp-conversion', langs: ['cpp', 'c'], test: /invalid conversion from|\bcannot convert\b/,
    kind: 'You tried to use a value as a type it cannot automatically become.',
    cause: 'The value on one side has a different type than what the other side needs, such as a pointer and an int.',
    question: 'What type does the value have, and what type does the place receiving it expect?',
  },
  {
    id: 'cpp-redefinition', langs: ['cpp', 'c'], test: /redefinition of|redeclaration of|conflicting declaration/,
    kind: 'Something is defined twice with the same name.',
    cause: 'A variable or function was declared again in the same scope, or the same code is included twice.',
    question: 'Where else in your file is this name declared, and do both really need to exist?',
  },
  {
    id: 'cpp-segfault', langs: ['cpp', 'c'], test: /Segmentation fault|SIGSEGV|exit(?:ed)? (?:code|status) 139/,
    kind: 'Your program touched memory it is not allowed to use, so the system stopped it.',
    cause: 'Common causes are an index outside an array, a pointer that is null or dangling, or endless recursion.',
    question: 'Which array index or pointer is used just before the crash, and could it be out of range or null?',
  },
  {
    id: 'cpp-fpe', langs: ['cpp', 'c'], test: /Floating point exception|SIGFPE/,
    kind: 'Your program did an illegal arithmetic operation and was stopped.',
    cause: 'In practice this is almost always an integer division or modulo by zero.',
    question: 'Which divisor or modulo operand could be zero when the program runs?',
  },
  {
    id: 'cpp-out-of-range', langs: ['cpp', 'c'], test: /out_of_range|_M_range_check/,
    kind: 'You used a position that is outside a vector or string.',
    cause: 'The index is not smaller than the size, or the container is empty.',
    question: 'How many elements does the container hold, and what index does your code ask for?',
  },
  {
    id: 'cpp-bad-alloc', langs: ['cpp', 'c'], test: /bad_alloc/,
    kind: 'The program asked for more memory than it could get.',
    cause: 'A size is huge or negative by mistake, or memory is allocated in a loop that never frees it.',
    question: 'What size is requested at the allocation, and is that number what you meant?',
  },
  {
    id: 'cpp-stack-smash', langs: ['cpp', 'c'], test: /stack smashing detected/,
    kind: 'Your program wrote past the end of an array on the stack.',
    cause: 'A write used an index beyond the array size, which overwrote nearby memory.',
    question: 'Which array do you write to, and what is the largest index your loop can reach?',
  },
  {
    id: 'cpp-no-return', langs: ['cpp', 'c'], test: /control reaches end of non-void function/,
    kind: 'A function that should give back a value can finish without doing so.',
    cause: 'Some path through the function, such as an else branch or a loop that ends, has no return.',
    question: 'Can you follow each path through this function and see a return at the end of every one?',
  },

  // ---- Java ----
  {
    id: 'java-symbol', langs: ['java'], test: q('cannot find symbol(?:[\\s\\S]{0,300}?symbol:\\s+(?:variable|method|class)\\s+(\\w+))?'),
    symbol: (m) => m[1] || '',
    kind: 'The compiler does not know the name "{name}" used here.',
    cause: 'It is misspelled, declared in a different scope, missing an import, or has the wrong capitalisation.',
    question: 'Where do you declare "{name}", and does it match this spelling and capitalisation exactly?',
  },
  {
    id: 'java-semicolon', langs: ['java'], test: q('error: <Q1>?;<Q2>? expected'),
    kind: 'The compiler expected a semicolon and did not find one.',
    cause: 'A statement is missing its ending semicolon. The error often points just after the missing one.',
    question: 'Check the line named and the one above it: does every statement end the way it should?',
  },
  {
    id: 'java-incompatible', langs: ['java'], test: /incompatible types/,
    kind: 'You used a value where a different type is needed.',
    cause: 'For example, putting a decimal into an int, text into a number, or the reverse. Java will not guess.',
    question: 'What is the type of the value on the right, and what type does the thing on the left accept?',
  },
  {
    id: 'java-missing-return', langs: ['java'], test: /missing return statement/,
    kind: 'A method that promises a value can end without giving one.',
    cause: 'Some path through the method, such as the else of an if or the end of a loop, has no return.',
    question: 'Can you follow each path through this method and see a return at the end of every one?',
  },
  {
    id: 'java-classname', langs: ['java'], test: /class (\w+) is public, should be declared in a file named/,
    symbol: (m) => m[1],
    kind: 'A public class must live in a file with the same name as the class.',
    cause: 'Your public class is called "{name}", but the file has a different name.',
    question: 'Does the name of your public class match the file name exactly, including capital letters?',
  },
  {
    id: 'java-string-index', langs: ['java'], test: /StringIndexOutOfBoundsException/,
    kind: 'You asked for a character position that is not in the string.',
    cause: 'The index is negative or not smaller than the length. Positions start at 0.',
    question: 'How long is the string at this point, and what index does your code use?',
  },
  {
    id: 'java-array-index', langs: ['java'], test: /(?:Array)?IndexOutOfBoundsException/,
    kind: 'You asked for a position that is not in the array or list.',
    cause: 'The index is negative, or not smaller than the length. Positions start at 0.',
    question: 'How many elements does it hold, and what index value does this line use?',
  },
  {
    id: 'java-npe', langs: ['java'], test: /NullPointerException/,
    kind: 'You used something that holds null, which means "no object".',
    cause: 'A variable was never given an object, or a method returned null, and then you called something on it.',
    question: 'Which variable on this line could be null, and where does it get its value?',
  },
  {
    id: 'java-nfe', langs: ['java'], test: /NumberFormatException/,
    kind: 'Java could not turn some text into a number.',
    cause: 'The text has characters that are not part of a number, such as spaces, letters or nothing at all.',
    question: 'What exact text reaches the parse call, and does it look like a valid number?',
  },
  {
    id: 'java-input-mismatch', langs: ['java'], test: /InputMismatchException/,
    kind: 'The scanner read input of a different kind than your code asked for.',
    cause: 'For example, the code asks for a number but the next input is a word or a decimal.',
    question: 'In what order does your code read values, and does the input have the same order and kinds?',
    noInput: {
      cause: 'The program reads input but none was given.',
      question: 'Which line reads from the Scanner? Type its input into the Input (stdin) box under the code block.',
    },
  },
  {
    id: 'java-no-such-element', langs: ['java'], test: /NoSuchElementException/,
    kind: 'Your code tried to read something that is not there.',
    cause: 'The scanner has no more input, or an empty collection or iterator was asked for its next item.',
    question: 'How many values does your code read, and how many did the input actually have?',
    noInput: {
      cause: 'The program reads input but none was given.',
      question: 'Which line reads from the Scanner? Type its input into the Input (stdin) box under the code block.',
    },
  },
  {
    id: 'java-arith', langs: ['java'], test: /ArithmeticException: \/ by zero/,
    kind: 'You divided a whole number by zero.',
    cause: 'The value on the right of the division, or the remainder, was 0 when this line ran.',
    question: 'Which variable on this line could be zero when it runs, and how did it get that value?',
  },
  {
    id: 'java-stack-overflow', langs: ['java'], test: /StackOverflowError/,
    kind: 'A method kept calling itself until Java ran out of stack space.',
    cause: 'The recursion has no base case that stops it, or each call fails to get closer to that base case.',
    question: 'What condition makes this method stop calling itself, and does every call get closer to it?',
  },

  // ---- JavaScript ----
  {
    id: 'js-before-init', langs: ['javascript'], test: /ReferenceError: Cannot access '([\w$]+)' before initialization/,
    symbol: (m) => m[1],
    kind: 'You used "{name}" before the line that creates it has run.',
    cause: 'Variables made with let or const cannot be used above the line that declares them.',
    question: 'Which line declares "{name}", and does it run before this use?',
  },
  {
    id: 'js-not-defined', langs: ['javascript'], test: /ReferenceError: ([\w$]+) is not defined/,
    symbol: (m) => m[1],
    kind: 'JavaScript does not know the name "{name}" at this point.',
    cause: 'It was never declared, it is spelled differently elsewhere, or it lives in another scope.',
    question: 'Where do you declare "{name}", and is it spelled exactly the same here?',
  },
  {
    id: 'js-not-function', langs: ['javascript'], test: /TypeError: ([^\n]+?) is not a function/,
    symbol: (m) => lastWord(m[1]),
    kind: 'You called "{name}" like a function, but it is not one.',
    cause: 'The name may be misspelled, the value may be something else, or a method belongs to a different type.',
    question: 'What does "{name}" hold when this line runs, and is it really a function?',
  },
  {
    id: 'js-read-undefined', langs: ['javascript'], test: /TypeError: Cannot (?:read|set) propert(?:y|ies) of (?:undefined|null)(?: \((?:reading|setting) '([^']+)'\))?/,
    symbol: (m) => m[1] || '',
    kind: 'You tried to use a property of something that is undefined or null.',
    cause: 'The value in front of the dot does not exist yet, for example a missing object, array item or failed lookup.',
    question: 'Which value comes just before the dot on this line, and what is it when the line runs?',
  },
  {
    id: 'js-unexpected', langs: ['javascript'], test: /SyntaxError/,
    kind: 'JavaScript could not read the code because something is out of place.',
    cause: 'Usually a missing or extra bracket, brace, quote or comma, sometimes on an earlier line.',
    question: 'Are all the brackets, braces and quotes around the reported place opened and closed in pairs?',
  },
  {
    id: 'js-stack', langs: ['javascript'], test: /RangeError: Maximum call stack size exceeded/,
    kind: 'A function kept calling itself until JavaScript ran out of room.',
    cause: 'The recursion has no base case that stops it, or each call fails to get closer to that base case.',
    question: 'What condition makes this function stop calling itself, and does every call get closer to it?',
  },
  {
    id: 'js-const', langs: ['javascript'], test: /TypeError: Assignment to constant variable/,
    kind: 'You tried to give a new value to something declared with const.',
    cause: 'A const name cannot be reassigned after it is created.',
    question: 'Which variable is assigned on this line, and does it need to change over time?',
  },
  {
    id: 'js-not-iterable', langs: ['javascript'], test: /TypeError: [^\n]*? is not iterable/,
    kind: 'You used a value in a loop or spread that cannot be stepped through.',
    cause: 'The value is probably not an array or string, for example undefined, a number or a plain object.',
    question: 'What is the value you loop over here, and where does it come from?',
  },

  // ---- generic fallbacks ----
  {
    id: 'out-of-memory', langs: ['*'], test: /\bKilled\b|MemoryError|OutOfMemoryError|out of memory/i,
    kind: 'Your program used too much memory and was stopped.',
    cause: 'Usually a loop or recursion that keeps growing a list or string without stopping.',
    question: 'Which variable keeps getting bigger as the program runs, and what should stop it?',
  },
  {
    id: 'silent-exit', langs: ['*'], test: /^\s*$/,
    kind: 'The program stopped with an error code but printed no message.',
    cause: 'It may have exited on purpose, crashed quietly, or hit a runtime problem that prints nothing.',
    question: 'What is the last thing your program should do before it stops, and does it get that far?',
  },
];

export const UNKNOWN_ENTRY = {
  id: 'unknown',
  kind: 'Something went wrong, and the message has the clues.',
  cause: 'The last line of an error usually names the problem, and the line number shows where it was noticed.',
  question: 'Read the last line of the error first: what does it name, and which line of your code does it point to?',
};
